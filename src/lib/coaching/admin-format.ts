/** Shared (server + client) formatting and styles for the coach-admin coaching pages. */

const CENTRAL = "America/Chicago";

export function fmtCentral(iso: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) {
  return new Intl.DateTimeFormat("en-US", { timeZone: CENTRAL, timeZoneName: "short", ...opts }).format(new Date(iso));
}

export const COACHING_ADMIN_STYLES = `
.cc-wrap{display:flex;flex-direction:column;gap:14px;min-width:0}
.cc-head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:10px}
.cc-h1{font-size:17px;font-weight:700;color:var(--ca-text);letter-spacing:-.02em;margin:0}
.cc-sub{font-size:12px;color:var(--ca-text3);margin:2px 0 0}
.cc-tabs{display:flex;gap:0;border:1px solid var(--ca-bd);border-radius:9px;overflow:hidden;background:var(--ca-card);max-width:100%;overflow-x:auto}
.cc-tabs a{padding:9px 14px;font-size:12.5px;font-weight:600;color:var(--ca-text2);text-decoration:none;white-space:nowrap;min-height:40px;display:flex;align-items:center}
.cc-tabs a[aria-current="page"]{background:#2563EB;color:#fff}
.cc-card{border-radius:10px;border:1px solid var(--ca-bd);background:var(--ca-card);overflow:hidden;min-width:0}
.cc-card-h{padding:10px 14px;border-bottom:1px solid var(--ca-bd);background:var(--ca-raise);display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12.5px;font-weight:700;color:var(--ca-text)}
.cc-card-h span:last-child{font-weight:500;font-size:11px;color:var(--ca-text3)}
.cc-list{list-style:none;margin:0;padding:0}
.cc-row{display:block;padding:12px 14px;border-top:1px solid var(--ca-bd);text-decoration:none;color:inherit}
.cc-row:first-child{border-top:none}
.cc-row:hover{background:var(--ca-raise)}
.cc-row-top{display:flex;justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap}
.cc-name{font-size:13.5px;font-weight:700;color:var(--ca-text)}
.cc-meta{font-size:11.5px;color:var(--ca-text3);margin-top:2px}
.cc-ex{font-size:12.5px;color:var(--ca-text2);margin-top:6px;line-height:1.45;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.cc-badge{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;font-weight:700;border-radius:99px;padding:3px 8px;letter-spacing:.02em;white-space:nowrap}
.cc-b-over{background:#FEE2E2;color:#B91C1C}
.cc-b-due{background:#FEF3C7;color:#92400E}
.cc-b-pri{background:#EDE9FE;color:#5B21B6}
.cc-b-ok{background:#DCFCE7;color:#166534}
.cc-b-mute{background:var(--ca-raise);color:var(--ca-text3);border:1px solid var(--ca-bd)}
.cc-msgs{padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.cc-msg{border:1px solid var(--ca-bd);border-radius:10px;padding:10px 12px;background:var(--ca-raise);max-width:100%}
.cc-msg.coach{background:var(--ca-card);border-color:#93C5FD}
.cc-msg-h{font-size:11.5px;color:var(--ca-text3);display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:4px}
.cc-msg-b{font-size:13.5px;color:var(--ca-text);white-space:pre-wrap;word-break:break-word;line-height:1.55}
.cc-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.cc-btn{min-height:36px;padding:0 12px;border-radius:8px;border:1px solid var(--ca-bd);background:var(--ca-card);color:var(--ca-text);font-size:12.5px;font-weight:600;cursor:pointer}
.cc-btn:hover{border-color:#2563EB}
.cc-btn:disabled{opacity:.55;cursor:default}
.cc-btn-p{background:#2563EB;border-color:#2563EB;color:#fff}
.cc-btn-d{color:#B91C1C}
.cc-input,.cc-ta,.cc-sel{width:100%;border:1px solid var(--ca-bd);background:var(--ca-card);color:var(--ca-text);border-radius:8px;padding:9px 10px;font-size:14px;outline:none;min-height:40px}
.cc-ta{min-height:120px;resize:vertical;line-height:1.5}
.cc-input[type=time]{color-scheme:light dark}
.cc-input:focus,.cc-ta:focus,.cc-sel:focus{border-color:#2563EB}
.cc-form{padding:12px 14px;border-top:1px solid var(--ca-bd);display:flex;flex-direction:column;gap:8px}
.cc-help{font-size:11.5px;color:var(--ca-text3);line-height:1.5;margin:0}
.cc-err{font-size:12.5px;color:#B45309;margin:0}
.cc-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
.cc-win{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:6px;align-items:center;padding:8px 14px;border-top:1px solid var(--ca-bd)}
.cc-win select{grid-column:1 / -1}
@media (min-width:640px){.cc-win{grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr) auto}.cc-win select{grid-column:auto}}
.cc-kv{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0}
.cc-kv div{padding:12px 14px;border-top:1px solid var(--ca-bd)}
.cc-kv b{display:block;font-size:20px;color:var(--ca-text);letter-spacing:-.02em}
.cc-kv span{font-size:11px;color:var(--ca-text3);text-transform:uppercase;letter-spacing:.06em;font-weight:600}
@media (min-width:900px){.cc-grid{grid-template-columns:minmax(0,1.4fr) minmax(0,1fr)}.cc-kv{grid-template-columns:repeat(4,minmax(0,1fr))}}
`;
