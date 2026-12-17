// Route only /martyn-tour.mp4 here. Static Assets returns the complete file
// even when a media player asks for a byte range to seek to a chapter.
export default {
  async fetch(request, env) {
    const range = request.headers.get("Range");
    const file = await env.ASSETS.fetch(request);
    if (file.status !== 200) return file;
    const headers = new Headers(file.headers);
    headers.set("Accept-Ranges", "bytes");
    const full = () => new Response(file.body, { headers });
    if (request.method !== "GET" || !range) return full();
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!match || !(match[1] || match[2])) return full();
    const ifRange = request.headers.get("If-Range");
    if (ifRange && ifRange !== headers.get("ETag") && ifRange !== headers.get("Last-Modified")) return full();

    // The web edition is under 3 MB. Read this one fixed asset for partial requests.
    const bytes = await file.arrayBuffer();
    const size = bytes.byteLength;
    const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
    if (start > end) {
      return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + size } });
    }
    headers.set("Content-Range", "bytes " + start + "-" + end + "/" + size);
    headers.set("Content-Length", String(end - start + 1));
    return new Response(bytes.slice(start, end + 1), { status: 206, headers });
  },
};
