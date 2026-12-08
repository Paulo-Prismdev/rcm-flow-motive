import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { requireInternalUser } from '../../shared/internalAccess.ts';

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);

    const gate = await requireInternalUser(base44);
    if (gate.response) return gate.response;

    const { claimId, job_status, secondary_status } = await req.json();

    if (!claimId) {
      return Response.json({ error: 'claimId is required' }, { status: 400 });
    }

    const updateData = {};
    // The journey is held in journey_status; job_status is its legacy copy.
    if (job_status !== undefined) { updateData.job_status = job_status; updateData.journey_status = job_status; }
    if (secondary_status !== undefined) updateData.secondary_status = secondary_status;

    await base44.entities.Claim.update(claimId, updateData);

    return Response.json({ success: true });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
});