import mongoose from 'mongoose';

// Owner-controlled on/off switches. They live in the `settings` collection, document {key: 'main'},
// field featureFlags.<name> (the admin settings page writes the same document).
// A flag that is missing counts as `defaultValue`, so nothing changes until the owner switches it.
export async function isFeatureOn(name: string, defaultValue = true): Promise<boolean> {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) return defaultValue;
  try {
    const doc: any = await mongoose.connection.db
      .collection('settings')
      .findOne({ key: 'main' }, { projection: { featureFlags: 1 } });
    const value = doc?.featureFlags?.[name];
    return typeof value === 'boolean' ? value : defaultValue;
  } catch (e) {
    console.warn(`Could not read feature flag "${name}", using default:`, (e as any)?.message || e);
    return defaultValue;
  }
}

// Flag names used by the server
export const FLAGS = {
  // Linking a Customer ID to an account needs admin approval (Link requests page).
  // OFF: linking works as before (phone or email must match the customer record).
  customerLinkApproval: 'customerLinkApproval'
} as const;
