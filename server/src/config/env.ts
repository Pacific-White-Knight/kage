/**
 * KAGE_<name>, else the same setting under its name from before the rename to Kage
 * (MEDIA_NINJA_<name>, or MN_<name> for the shorter ones), so existing setups keep working.
 */
export const envGet = (name: string): string | undefined =>
  process.env[`KAGE_${name}`] || process.env[`MEDIA_NINJA_${name}`] || process.env[`MN_${name}`] || undefined;
