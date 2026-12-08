import 'server-only';

// Keep v1 active until migration 013 and the local timeout configuration are approved.
export function genericV2Enabled() {
  return process.env.WEBINTENTOS_GENERIC_V2_ENABLED === 'true';
}

// Advanced execution also requires the separately reviewed snapshot/commit migration.
export function genericAdvancedEnabled() {
  return genericV2Enabled() && process.env.WEBINTENTOS_GENERIC_ADVANCED_ENABLED === 'true';
}
