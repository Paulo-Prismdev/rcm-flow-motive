import { createClientFromRequest } from 'npm:@base44/sdk@0.8.25';
import * as XLSX from 'npm:xlsx@0.18.5';
import { requireInternalUser } from '../../shared/internalAccess.ts';

// Agile's monthly FNOL report (Excel or CSV) as a plain grid of cells, row by row,
// from the first sheet. The Agile FNOL page reads the grid itself: the report is
// grouped by client with its own header rows, so a header-keyed read would mangle it.
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const gate = await requireInternalUser(base44);
    if (gate.response) return gate.response;

    const { file_url } = await req.json();
    if (!file_url) return Response.json({ error: 'file_url is required' }, { status: 400 });

    const fileRes = await fetch(file_url);
    if (!fileRes.ok) return Response.json({ error: 'Failed to fetch file' }, { status: 400 });

    const workbook = XLSX.read(new Uint8Array(await fileRes.arrayBuffer()), { type: 'array', cellDates: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const grid = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: false, dateNF: 'dd/mm/yyyy', blankrows: false });

    return Response.json({ grid: grid.slice(0, 2000) });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
});
