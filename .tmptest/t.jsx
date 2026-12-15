import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { _TopicRow, _buildTopics } from '@/components/claims/FirstCallChecklist';
const claim = { client_name: 'John Smith', client_phone: '07700900123', loss_date: '2026-12-10', claim_type: 'Non-Fault - Own Insurer', circumstances: 'Rear ended at the lights on the A12 by a van that did not stop in time', unroadworthy: false, insurer: 'Aviva', policy_excess: 250, courtesy_car_required: 'Yes', driver_same_as_client: true };
const qc = new QueryClient();
for (const t of _buildTopics(claim)) {
  const html = renderToStaticMarkup(<QueryClientProvider client={qc}><_TopicRow topic={t} claim={claim} onSave={()=>{}} active={t.key==='accident'?'accident.incident_location':null} setActive={()=>{}} /></QueryClientProvider>);
  console.log(t.title, '|', html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim());
}
