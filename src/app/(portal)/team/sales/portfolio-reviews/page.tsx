'use client';

import React from 'react';
import Link from 'next/link';

const TILES = [
  {
    name: 'Client Directory & Pack Builder',
    badge: 'LIVE · DEV',
    description:
      'Canonical client list (1,501 households · 2,119 deals), owner/data cleanup, 1-click 4-step Portfolio Review PDF Pack, and Edit History with Undo.',
    href: '/portfolio-reviews',
    ready: true,
  },
  {
    name: 'Sales Meeting Outcomes',
    badge: 'LIVE',
    description:
      'Record Portfolio Review and Presentation Meeting 1 calendar outcomes, with stats, sales and lists.',
    href: '/team/sales/review-outcomes',
    ready: true,
  },
  {
    name: 'Booking & Cadence Planner',
    badge: 'LIVE · DEV',
    description:
      'Consultant coverage overview table (including Never Reviewed) and equity-prioritised 6–12 month calling & rebooking queue.',
    href: '/team/sales/portfolio-reviews/cadence',
    ready: true,
  },
];

export default function PortfolioReviewsHubPage() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="bg-[#1A1A1A] text-white px-6 py-5 border-b border-neutral-800">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/team/resources/new-initiatives"
              className="px-3 py-1.5 rounded-full text-xs font-semibold border border-neutral-600 text-neutral-200 hover:bg-neutral-800 whitespace-nowrap"
            >
              ← New Initiatives
            </Link>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Portfolio Reviews Hub</h1>
              <p className="text-xs text-neutral-400 mt-0.5">
                All Portfolio Review tools backed by the single canonical Neon Postgres baseline.
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-6 py-8">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {TILES.map((t) => (
            <div
              key={t.name}
              className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between shadow-sm hover:shadow-md transition"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      t.ready ? 'bg-[#FFD60A] text-[#1A1A1A]' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {t.badge}
                  </span>
                </div>
                <h2 className="text-base font-extrabold text-slate-900 mb-1.5">{t.name}</h2>
                <p className="text-xs text-slate-600 leading-relaxed">{t.description}</p>
              </div>
              <div className="mt-5">
                {t.ready ? (
                  <Link
                    href={t.href}
                    className="inline-block px-4 py-2 rounded-full text-xs font-bold bg-[#1A1A1A] text-white hover:bg-neutral-800"
                  >
                    Open Tool →
                  </Link>
                ) : (
                  <Link
                    href={t.href}
                    className="inline-block px-4 py-2 rounded-full text-xs font-semibold border border-slate-300 text-slate-600 hover:bg-slate-100"
                  >
                    Preview Cadence Filters →
                  </Link>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
