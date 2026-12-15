// User email validation and storage
// Blocks shared email accounts, allows individual @buyersclub.com.au accounts

// Shared mailboxes in Google Workspace (JT 15/12): they can't be tied to a person, so they can't save.
// test.1@ and test.2@ stay allowed for JT's testing.
export const SHARED_MAILBOXES = [
  'accounts', 'agreements', 'automations', 'construction', 'contracts', 'events', 'fcd', 'finance',
  'info', 'leave', 'marketing', 'packaging', 'properties', 'property', 'research', 'webinar',
].map((name) => `${name}@buyersclub.com.au`);
const BLOCKED_EMAILS = SHARED_MAILBOXES;
const ALLOWED_DOMAIN = '@buyersclub.com.au';
const USER_EMAIL_STORAGE_KEY = 'property-review-user-email';

export interface UserEmailValidation {
  isValid: boolean;
  email: string | null;
  error: string | null;
}

/**
 * Validate email address
 * - Must be @buyersclub.com.au domain
 * - Cannot be a shared mailbox (SHARED_MAILBOXES)
 */
export function validateUserEmail(email: string): UserEmailValidation {
  if (!email || email.trim() === '') {
    return {
      isValid: false,
      email: null,
      error: 'Email address is required',
    };
  }

  const normalizedEmail = email.trim().toLowerCase();

  // Check if blocked email
  if (BLOCKED_EMAILS.includes(normalizedEmail)) {
    return {
      isValid: false,
      email: null,
      error: 'Shared email accounts (e.g. Finance@, Property@ or Packaging@) are not allowed. Please use your individual @buyersclub.com.au email address.',
    };
  }

  // Check domain
  if (!normalizedEmail.endsWith(ALLOWED_DOMAIN)) {
    return {
      isValid: false,
      email: null,
      error: `Only @buyersclub.com.au email addresses are allowed.`,
    };
  }

  // Basic email format validation
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(normalizedEmail)) {
    return {
      isValid: false,
      email: null,
      error: 'Invalid email format',
    };
  }

  return {
    isValid: true,
    email: normalizedEmail,
    error: null,
  };
}

/**
 * Why a save must be refused, or null if the editor is a named person.
 * `email` is the Cloudflare login email (emailFromHeaders), so the edit log always names who saved.
 */
export function saveIdentityError(email: string | null): string | null {
  if (!email) return 'NOT SAVED - your Google login could not be confirmed. Open the tool at https://buyersclubtools.com.au, sign in with your own Google account and try again.';
  if (BLOCKED_EMAILS.includes(email.trim().toLowerCase())) return `NOT SAVED - ${email} is a shared mailbox. Sign in to Google with your own @buyersclub.com.au account and try again.`;
  return null;
}

/**
 * Get user email from localStorage
 */
export function getUserEmail(): string | null {
  if (typeof window === 'undefined') return null;
  
  try {
    const stored = localStorage.getItem(USER_EMAIL_STORAGE_KEY);
    return stored ? JSON.parse(stored) : null;
  } catch {
    return null;
  }
}

/**
 * Save user email to localStorage
 */
export function saveUserEmail(email: string): boolean {
  if (typeof window === 'undefined') return false;
  
  const validation = validateUserEmail(email);
  if (!validation.isValid) {
    return false;
  }

  try {
    localStorage.setItem(USER_EMAIL_STORAGE_KEY, JSON.stringify(validation.email));
    return true;
  } catch {
    return false;
  }
}

/**
 * Clear user email from localStorage
 */
export function clearUserEmail(): void {
  if (typeof window === 'undefined') return;
  
  try {
    localStorage.removeItem(USER_EMAIL_STORAGE_KEY);
  } catch {
    // Ignore errors
  }
}

/**
 * Check if user email is set and valid
 */
export function hasValidUserEmail(): boolean {
  const email = getUserEmail();
  if (!email) return false;
  
  const validation = validateUserEmail(email);
  return validation.isValid;
}

/**
 * Get user email — tries Cloudflare header first, falls back to localStorage.
 * For use in client components.
 */
export async function getAuthEmail(): Promise<string | null> {
  try {
    const res = await fetch('/api/auth/me');
    if (res.ok) {
      const data = await res.json();
      if (data.email) return data.email;
    }
  } catch {}
  return getUserEmail(); // localStorage fallback
}





