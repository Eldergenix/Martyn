async () => {
  const plan = /* PLAN */null;
  const require = (condition, message) => { if (!condition) throw new Error(message); };
  const canonical = value => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
  const sha = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(value)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const base = `/accounts/${plan.accountId}/workers/scripts/${plan.worker}`;
  const get = async (suffix, query) => {
    const response = await cloudflare.request({ method: 'GET', path: base + suffix, ...(query ? { query } : {}) });
    require(response.success, `Cannot read ${suffix || 'Worker'}: ${response.status}`);
    return response.result;
  };
  const [multipart, settings, deployments, versions, version] = await Promise.all([
    get(''), get('/settings'), get('/deployments', { per_page: 1 }), get('/versions', { per_page: 1 }),
    get(`/versions/${plan.baselineVersionId}`),
  ]);
  require(versions.items?.[0]?.id === plan.baselineVersionId, 'The latest uploaded version changed');
  const deployed = deployments.deployments?.[0]?.versions;
  require(deployed?.length === 1 && deployed[0].percentage === 100 &&
    deployed[0].version_id === plan.baselineVersionId, 'The active deployment changed');
  require(await sha(JSON.stringify(canonical(settings))) ===
    '0eefc8373bbc678e1b4ea4e89d8a3d3f713fae1e565240ef540ef91b9285e96c', 'Live settings changed');
  const placement = version.resources?.script_runtime?.placement ?? version.resources?.script?.placement;
  require(version.id === plan.baselineVersionId && placement?.mode === 'targeted' &&
    placement.target?.length === 1 && placement.target[0].id === 2 &&
    placement.target[0].type === 'region' && placement.target[0].region === 'aws:us-west-2' &&
    settings.placement?.mode === 'targeted' && settings.placement.target?.length === 1 &&
    settings.placement.target[0] === placement.target[0].id, 'Existing placement target changed');

  require(typeof multipart === 'string', 'Worker content is not multipart text');
  const boundaryLine = multipart.slice(0, multipart.indexOf('\r\n'));
  require(/^--[a-zA-Z0-9_-]+$/.test(boundaryLine), 'Unexpected multipart boundary');
  const start = multipart.indexOf('\r\n\r\n') + 4;
  const end = multipart.lastIndexOf('\r\n' + boundaryLine);
  require(start > 3 && end > start && [...multipart.matchAll(/Content-Disposition:/g)].length === 1 &&
    multipart.slice(0, start).includes('name="app.js"'), 'Unexpected Worker module structure');
  const baseline = multipart.slice(start, end);
  require(await sha(baseline) === plan.baselineSha256, 'The exact live Worker changed');
  let output = baseline;
  for (const patch of [...plan.patches].reverse()) {
    require(baseline.slice(patch.start, patch.end) === patch.before, `Changed source span: ${patch.label}`);
    output = output.slice(0, patch.start) + patch.after + output.slice(patch.end);
  }
  require(await sha(output) === plan.outputSha256, 'Prepared output hash differs');
  let inverse = output;
  for (const patch of [...plan.patches].reverse()) {
    const index = inverse.indexOf(patch.after);
    require(index >= 0 && inverse.indexOf(patch.after, index + patch.after.length) < 0,
      `Ambiguous inverse: ${patch.label}`);
    inverse = inverse.slice(0, index) + patch.before + inverse.slice(index + patch.after.length);
  }
  require(inverse === baseline, 'Non-Sites bytes changed');

  const bindingNames = settings.bindings.map(binding => binding.name);
  require(bindingNames.length === 22 && new Set(bindingNames).size === 22, 'Unexpected existing bindings');
  require(Object.keys(plan.bindings).length === 4 &&
    Object.keys(plan.bindings).every(name => !bindingNames.includes(name)), 'Sites bindings already exist');
  const metadata = {
    ...settings,
    main_module: plan.module,
    // Settings exposes the target's numeric ID; uploads need its expanded region.
    placement: { mode: placement.mode, target: placement.target.map(target => ({ region: target.region })) },
    annotations: Object.fromEntries(Object.entries(settings.annotations ?? {})
      .filter(([key]) => key !== 'workers/triggered_by')),
    bindings: [
      ...bindingNames.map(name => ({ name, type: 'inherit' })),
      ...Object.entries(plan.bindings).map(([name, text]) => ({ name, type: 'plain_text', text })),
    ],
  };
  const boundary = boundaryLine.slice(2);
  const body = `${boundaryLine}\r\nContent-Disposition: form-data; name="metadata"\r\n` +
    `Content-Type: application/json\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `${boundaryLine}\r\nContent-Disposition: form-data; name="app.js"; filename="app.js"\r\n` +
    `Content-Type: application/javascript+module\r\n\r\n${output}\r\n${boundaryLine}--\r\n`;
  const response = await cloudflare.request({
    method: 'PUT', path: base, query: { bindings_inherit: 'strict' },
    contentType: `multipart/form-data; boundary=${boundary}`, rawBody: true, body,
  });
  return {
    success: response.success, status: response.status, errors: response.errors,
    messages: response.messages, worker: plan.worker, outputSha256: plan.outputSha256,
    exactInverse: true, retainedBindingCount: bindingNames.length,
    addedBindings: Object.keys(plan.bindings), etag: response.result?.etag,
    modifiedOn: response.result?.modified_on,
  };
}
