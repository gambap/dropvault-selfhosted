import { Hono } from 'hono';
import { Env, Variables } from '../types';
import {
  CliUploadError,
  initCliUploadByToken,
  uploadCliPartByToken,
  completeCliUploadByToken,
  uploadCliDirectByToken,
} from '../lib/cliUploads';

const cliUploadRoutes = new Hono<{ Bindings: Env, Variables: Variables }>();

cliUploadRoutes.onError((err, c) => {
  if (err instanceof CliUploadError) {
    return c.json({ error: err.message }, err.status as any);
  }
  throw err;
});

function formatCompletionResponse(c: any, result: { id: string; name: string; size: number; mime_type: string; folder_id: string | null }) {
  const accept = (c.req.header('accept') || '').toLowerCase();
  if (accept.includes('application/json')) {
    return c.json({ ok: true, ...result });
  }
  return c.text(`Uploaded ${result.name} (${result.size} bytes)\n`, 200);
}

// Chunked protocol (works for any file size, updates real-time progress per part)
cliUploadRoutes.post('/:token/init', async (c) => {
  const res = await initCliUploadByToken(c.env, c.req.param('token'), c.req.raw);
  return c.json(res);
});

cliUploadRoutes.put('/:token/part/:n', async (c) => {
  const res = await uploadCliPartByToken(c.env, c.req.param('token'), c.req.param('n'), c.req.raw);
  return c.json(res);
});

cliUploadRoutes.post('/:token/complete', async (c) => {
  const res = await completeCliUploadByToken(c.env, c.req.param('token'));
  return formatCompletionResponse(c, res);
});

// Single-shot streaming upload (curl -T / irm -Method Put / curl -F)
cliUploadRoutes.put('/:token', async (c) => {
  const res = await uploadCliDirectByToken(c.env, c.req.param('token'), c.req.raw);
  return formatCompletionResponse(c, res);
});

cliUploadRoutes.post('/:token', async (c) => {
  const res = await uploadCliDirectByToken(c.env, c.req.param('token'), c.req.raw);
  return formatCompletionResponse(c, res);
});

export default cliUploadRoutes;
