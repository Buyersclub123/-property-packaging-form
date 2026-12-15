import { NextRequest, NextResponse } from 'next/server';
import { getRedisClient } from '@/lib/redis';
import { updateCachedRecord } from '@/lib/dealSheetCache';
import { recordDealSheetLink } from '@/lib/linkSweep';
import { writeOppMirrors, clearOppMirrors, verifyBothSides, mirrorValues, blankMirrors, integrityResponse, prepareHandback, applyHandback, handbackCheck, type Handback } from '@/lib/dealSheetLinkSync';
import { emailFromHeaders } from '@/lib/tileAccess';
import { saveIdentityError } from '@/lib/userAuth';
import { whoName } from '@/lib/reviewOutcomes/contactNote';
import { addUnlinkAck } from '@/lib/unlinkAcks';

const GHL_OBJECT_ID = '692d04e3662599ed0c29edfa';
const BEARER_TOKEN = process.env.GHL_BEARER_TOKEN || '';
const LOCATION_ID = process.env.GHL_LOCATION_ID || '';

const GHL_API_BASE = 'https://services.leadconnectorhq.com';
const ASSIGNED_BA_FIELD_ID = 'NXqFwEzo28k6lOkbyT5N';
const ARCHIVE_KEY = 'deal_events:fallthrough';

interface ArchiveEntry {
  eventType: 'client_change';
  recordId: string;
  propertyAddress: string;
  timestamp: string;
  transitionType: 'client_edited' | 'reassigned' | 'reverted_to_speculative' | 'client_removed';
  fromStatus: string;
  toStatus: string;
  incoming: {
    linked_opportunity_id: string;
    client_closed: string;
    closing_ba: string;
    closing_price: string;
    closing_date: string;
  };
  outgoing: {
    linked_opportunity_id: string;
    client_closed: string;
    closing_ba: string;
    closing_price: string;
    closing_date: string;
  };
  opportunity: {
    id: string;
    name: string;
    opportunityOwnerId: string | null;
  };
}

export async function POST(request: NextRequest) {
  try {
    const email = emailFromHeaders(request.headers);
    const identityError = saveIdentityError(email);
    if (identityError) {
      return NextResponse.json({ error: identityError }, { status: 403 });
    }
    const body = await request.json();
    const {
      recordId,
      opportunityId,
      opportunityName,
      assignedBA,
      totalPurchasePrice,
      closingDate,
      transitionType,
      writeBaToOpportunity,
      offerStatus,
      offerPrice: offerPriceParam,
      offerPriceLand,
      offerPriceBuild,
    } = body as {
      recordId?: string;
      opportunityId?: string;
      opportunityName?: string;
      assignedBA?: string;
      totalPurchasePrice?: string;
      closingDate?: string;
      transitionType?: ArchiveEntry['transitionType'];
      writeBaToOpportunity?: boolean;
      offerStatus?: string;
      offerPrice?: string;
      offerPriceLand?: string;
      offerPriceBuild?: string;
    };

    if (!recordId || !transitionType) {
      return NextResponse.json(
        { error: 'recordId and transitionType are required' },
        { status: 400 }
      );
    }

    // 1. Fetch the existing record (outgoing values for archive) and keep status.
    const getUrl = `${GHL_API_BASE}/objects/${GHL_OBJECT_ID}/records/${recordId}?_t=${Date.now()}&locationId=${LOCATION_ID}`;
    const getRes = await fetch(getUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${BEARER_TOKEN}`,
        Version: '2021-07-28',
        'Content-Type': 'application/json',
      },
    });

    let currentStatus = '';
    let propertyAddress = '';
    let outgoingOppId = '';
    let outgoingClient = '';
    let outgoingBA = '';
    let outgoingPrice = '';
    let outgoingDate = '';

    if (!getRes.ok) {
      return NextResponse.json(
        { error: `LINK INTEGRITY FAILURE - could not read the Property Record before writing (GHL ${getRes.status})` },
        { status: 502 }
      );
    }
    {
      const data = await getRes.json();
      const p = data.record?.properties || data.properties || {};
      currentStatus = p.status || '';
      propertyAddress = p.property_address || '';
      outgoingOppId = p.linked_opportunity_id || '';
      outgoingClient = p.client_closed || '';
      outgoingBA = p.closing_ba || '';
      outgoingPrice = p.closing_price || '';
      outgoingDate = p.closing_date || '';
    }

    const isRemove = transitionType === 'reverted_to_speculative' || transitionType === 'client_removed';

    // 2. Prepare the new values.
    const newClient = transitionType === 'reverted_to_speculative'
      ? 'SPECULATIVE EOI'
      : transitionType === 'client_removed'
      ? ''
      : opportunityName || outgoingClient;
    const newOppId = isRemove ? '' : opportunityId || outgoingOppId;
    const newBA = isRemove ? '' : assignedBA || '';
    const newPrice = isRemove ? '' : (totalPurchasePrice || outgoingPrice);
    const newDate = isRemove ? '' : closingDate || '';

    // 3. Archive the outgoing client first if there is one, or on any explicit client change.
    const hadOutgoing = outgoingOppId || outgoingClient || outgoingBA || outgoingPrice || outgoingDate;
    const shouldArchive = hadOutgoing || transitionType === 'reverted_to_speculative' || transitionType === 'client_removed';
    let archiveOk = true;
    if (shouldArchive) {
      let opportunityOwnerId: string | null = null;
      let opportunityNameFromOpp = '';
      if (outgoingOppId) {
        try {
          const oppRes = await fetch(`${GHL_API_BASE}/opportunities/${outgoingOppId}?locationId=${LOCATION_ID}`, {
            headers: { Authorization: `Bearer ${BEARER_TOKEN}`, Version: '2021-07-28' },
            cache: 'no-store',
          });
          if (oppRes.ok) {
            const o = await oppRes.json();
            const opp = o.opportunity || o;
            opportunityNameFromOpp = opp.name || '';
            opportunityOwnerId = opp.assignedTo || null;
          }
        } catch { /* best effort */ }
      }

      const archive: ArchiveEntry = {
        eventType: 'client_change',
        recordId,
        propertyAddress,
        timestamp: new Date().toISOString(),
        transitionType,
        fromStatus: currentStatus,
        toStatus: currentStatus,
        outgoing: {
          linked_opportunity_id: outgoingOppId,
          client_closed: outgoingClient,
          closing_ba: outgoingBA,
          closing_price: outgoingPrice,
          closing_date: outgoingDate,
        },
        incoming: {
          linked_opportunity_id: newOppId,
          client_closed: newClient,
          closing_ba: newBA,
          closing_price: newPrice,
          closing_date: newDate,
        },
        opportunity: {
          id: outgoingOppId,
          name: outgoingClient || opportunityNameFromOpp,
          opportunityOwnerId,
        },
      };

      try {
        const redis = await getRedisClient();
        await redis.rPush(ARCHIVE_KEY, JSON.stringify(archive));
      } catch (redisErr) {
        console.error('Redis archive push failed (non-fatal):', redisErr);
        archiveOk = false;
      }
    }

    // 3b. Unlinking an opportunity hands it back (JT 17/11): contact note first, before anything is cleared.
    let handback: Handback | null = null;
    if (isRemove && outgoingOppId) {
      try {
        handback = await prepareHandback({
          oppId: outgoingOppId,
          address: propertyAddress,
          stageId: String(body.handbackStageId || ''),
          reason: String(body.unlinkReason || '').trim(),
          by: email ? whoName(email) : 'Unknown user',
        });
      } catch (e) {
        return NextResponse.json({ error: `UNLINK NOT DONE - ${e instanceof Error ? e.message : String(e)}` }, { status: 400 });
      }
    }

    // 4. Write the updated CO record.
    // If a revert status was requested (e.g. "Available", "Close Lost"), use it;
    // otherwise keep the current status.
    const newStatus = (isRemove && body.revertStatus) ? body.revertStatus : currentStatus;

    const properties: Record<string, string | null> = {
      status: newStatus,
      linked_opportunity_id: newOppId,
      client_closed: newClient,
      closing_ba: newBA,
      closing_date: newDate || null,
    };

    // When fully unlinking (client_removed), clear offer and EOI fields.
    // reverted_to_speculative keeps offer data intact — only the opp link is removed.
    if (transitionType === 'client_removed') {
      properties.offer_price = '';
      properties.offer_price_land = '';
      properties.offer_price_build = '';
      properties.offer_status = '';
      properties.eoi_notes = '';
      properties.closing_price = '';
    }

    // Non-remove: write offer price/status when explicitly provided (e.g. Mark Accepted)
    if (!isRemove) {
      if (offerStatus) properties.offer_status = offerStatus;
      if (offerPriceParam) properties.offer_price = offerPriceParam;
      if (offerPriceLand) properties.offer_price_land = offerPriceLand;
      if (offerPriceBuild) properties.offer_price_build = offerPriceBuild;
    }

    // F70: Close $ (closing_price) only populated when status is Accepted.
    // Determine the effective status after this update.
    const effectiveStatus = (isRemove && body.revertStatus) ? body.revertStatus
      : offerStatus || currentStatus;
    const isEffectivelyAccepted = effectiveStatus?.toLowerCase() === 'accepted';
    if (!isRemove) {
      properties.closing_price = isEffectivelyAccepted ? newPrice : '';
    }

    const putUrl = `${GHL_API_BASE}/objects/${GHL_OBJECT_ID}/records/${recordId}?locationId=${LOCATION_ID}`;
    const putRes = await fetch(putUrl, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${BEARER_TOKEN}`,
        Version: '2021-07-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ properties }),
    });

    if (!putRes.ok) {
      const errorText = await putRes.text();
      console.error('GHL update-client failed:', putRes.status, errorText);
      return NextResponse.json(
        { error: `GHL API error: ${putRes.status}` },
        { status: putRes.status }
      );
    }
    await recordDealSheetLink(recordId, newOppId, 'update-client');

    // Both sides in one action: the linked opp's mirrors from the record; the outgoing opp's mirrors cleared
    // (reassign / unlink); then both sides read back.
    const oldOpp = outgoingOppId && outgoingOppId !== newOppId ? outgoingOppId : '';
    try {
      if (newOppId) await writeOppMirrors(newOppId, recordId, propertyAddress);
      if (oldOpp) await (handback ? applyHandback(handback) : clearOppMirrors(oldOpp));
      await verifyBothSides({
        recordId,
        recordOpp: newOppId,
        opps: [
          ...(newOppId ? [{ oppId: newOppId, label: 'Linked', want: mirrorValues(newOppId, recordId, propertyAddress) }] : []),
          ...(oldOpp ? [handback ? handbackCheck(handback) : { oppId: oldOpp, label: 'Previous', want: blankMirrors() }] : []),
        ],
      });
    } catch (e) {
      console.error('Deal Sheet link integrity (update-client):', e);
      await updateCachedRecord(recordId);
      return NextResponse.json(integrityResponse(e), { status: 502 });
    }

    // 5. Write back the BA to the opportunity if it changed (reassign / client_edited).
    let baWriteBackOk = true;
    // The client compares the chosen BA against the OPPORTUNITY's current value,
    // which is the only correct baseline — the record's own closing_ba is the copy
    // that drifts, so comparing to it silently skips exactly the repairs we need.
    const changedBA = !isRemove && assignedBA && writeBaToOpportunity !== false;
    if (changedBA && opportunityId) {
      try {
        const oppRes = await fetch(`${GHL_API_BASE}/opportunities/${opportunityId}?locationId=${LOCATION_ID}`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${BEARER_TOKEN}`,
            Version: '2021-07-28',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            customFields: [{ id: ASSIGNED_BA_FIELD_ID, field_value: assignedBA }],
          }),
        });
        if (!oppRes.ok) {
          console.error('Opportunity BA write-back failed:', oppRes.status, await oppRes.text());
          baWriteBackOk = false;
        }
      } catch (oppErr) {
        console.error('Opportunity BA write-back error:', oppErr);
        baWriteBackOk = false;
      }
    }

    try {
      const redis = await getRedisClient();
      await redis.zAdd('recent_changes', { score: Date.now(), value: recordId });
    } catch (redisErr) {
      console.error('Redis recent_changes push failed (non-fatal):', redisErr);
    }

    // One acknowledgement item per unlink (Deal Sheet header list).
    let ackError = '';
    if (handback) {
      try {
        await addUnlinkAck({
          recordId, address: propertyAddress, oppId: handback.oppId, oppName: handback.oppName,
          byEmail: email || '', byName: email ? whoName(email) : 'Unknown user', reason: String(body.unlinkReason || '').trim(),
          stageId: handback.stageId, stageName: handback.stageName, noteId: handback.noteId,
        });
      } catch (e) {
        ackError = e instanceof Error ? e.message : String(e);
        console.error('Unlink acknowledgement item not saved:', e);
      }
    }

    // Update the record in the shared cache
    await updateCachedRecord(recordId);

    return NextResponse.json({
      success: true,
      ackError,
      archiveOk,
      baWriteBackOk,
      handback,
      record: await putRes.json(),
    });
  } catch (error) {
    console.error('Update client error:', error);
    return NextResponse.json(
      { error: 'Failed to update client link' },
      { status: 500 }
    );
  }
}
