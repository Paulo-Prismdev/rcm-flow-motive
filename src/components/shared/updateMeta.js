// When an update happened and who it's from. Logged-on-behalf updates carry
// occurred_at / logged_by; everything else falls back to the built-in fields.
export const updateWhen = (u) => (u && (u.occurred_at || u.created_date)) || null;
export const updateWho = (u) => (u && (u.logged_by || u.created_by)) || '';
