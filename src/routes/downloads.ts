import { R2ObjectBody } from '../types';

export function buildDownloadHeaders(file: any, object: R2ObjectBody, forceAttachment: boolean, inlineView = false): Headers {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  const safeName = String(file.name || 'file').replace(/[\r\n"\\]/g, '_');
  const asciiName = safeName.replace(/[^\x20-\x7E]/g, '_');
  const encodeDisp = (dispType: 'inline' | 'attachment') => (
    asciiName === safeName
      ? `${dispType}; filename="${asciiName}"`
      : `${dispType}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
  );

  if (Boolean(file.is_html_package)) {
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Content-Disposition', encodeDisp(forceAttachment ? 'attachment' : 'inline'));
    if (!forceAttachment) {
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Referrer-Policy', 'no-referrer');
      headers.set(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"
      );
    }
    return headers;
  }

  if (inlineView) {
    const mime = String(file.mime_type || '').toLowerCase();
    const name = String(file.name || '').toLowerCase();
    const isPdf = mime === 'application/pdf' || name.endsWith('.pdf');
    const isHtml = mime === 'text/html' || name.endsWith('.html') || name.endsWith('.htm');
    const contentType = isPdf
      ? 'application/pdf'
      : isHtml
        ? 'text/html; charset=utf-8'
        : ((file.facade_mime_type || file.mime_type || 'application/octet-stream') as string);
    headers.set('Content-Type', contentType);
    headers.set('Content-Disposition', encodeDisp('inline'));
    headers.set('Cache-Control', 'private, no-store');
    headers.set('X-Content-Type-Options', 'nosniff');
    if (isHtml) {
      headers.set('Referrer-Policy', 'no-referrer');
    }
    return headers;
  }

  if (file.mime_type) headers.set('Content-Type', file.mime_type as string);
  if (file.facade_mime_type) headers.set('Content-Type', file.facade_mime_type as string);
  headers.set('Content-Disposition', encodeDisp('attachment'));
  return headers;
}
