// Explicit manual test: uses the deployed gateway's named Tunnel/Access provider.
// The provider must already hold PRAXA_LOCAL_BRIDGE_CLOUDFLARE_API_TOKEN with
// Cloudflare Tunnel Edit, Access Apps/Policies Edit, Access Service Tokens Edit,
// Access Organization Read, and zone-scoped DNS Edit for the configured zone.
// No connector or Access secret is placed in argv or printed in test output.
// Optional PRAXA_LOCAL_BRIDGE_CONTROL_PLANE_REVIEW=1 pauses after registration
// for an explicit stdin acknowledgement of the owned resource configuration.
process.env.PRAXA_LOCAL_BRIDGE_TEST_NAMED = '1';
await import('./test-local-bridge-api.mjs');
