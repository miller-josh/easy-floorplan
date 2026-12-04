import React, { useEffect, useState } from "react";
import { layersOf } from "./model";

const fmtDate = (iso) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function HistoryPanel({ api, planId, canRestore, currentRev, onPreview, onClose }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { api.listRevisions(planId).then((r) => setRows(r.revisions)).catch(() => setErr("Couldn’t load history.")); }, [api, planId]);
  const open = async (rev) => {
    try { const r = await api.getRevision(planId, rev.rev); onPreview({ ...r, rev: rev.rev, by: rev.saved_by_name, at: rev.saved_at }); }
    catch { setErr("Couldn’t load that revision."); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="History" onClick={(e) => e.stopPropagation()}>
        <h2>History <button onClick={onClose}>Close</button></h2>
        {err && <div className="empty">{err}</div>}
        {!rows && !err && <div className="empty">Loading…</div>}
        <ul className="hist">
          {rows?.map((r) => (
            <li key={r.rev}>
              <div className="meta">
                <strong>Rev {r.rev}{r.rev === currentRev ? " (current)" : ""}</strong> · {r.saved_by_name || "Someone"}
                <small>{fmtDate(r.saved_at)}{r.note ? " · " + r.note : ""}</small>
              </div>
              <button onClick={() => open(r)}>Preview</button>
            </li>
          ))}
        </ul>
        {!canRestore && <div className="note">Only editors can restore a revision.</div>}
      </div>
    </div>
  );
}

export function SharePanel({ api, planId, onClose }) {
  const [data, setData] = useState(null);
  const [role, setRole] = useState("editor");
  const [link, setLink] = useState(null);
  const [msg, setMsg] = useState(null);
  const load = () => api.listMembers(planId).then(setData).catch(() => setMsg("Couldn’t load members."));
  useEffect(() => { load(); }, [planId]);
  const url = (t) => `${location.origin}/#invite/${t}`;
  const make = async () => { try { const r = await api.createInvite(planId, role); setLink(url(r.token)); load(); } catch { setMsg("Couldn’t create the invite."); } };
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); setMsg("Link copied."); } catch { setMsg("Copy is blocked. Select the link and copy it."); } };
  const act = async (fn) => { try { await fn(); load(); } catch { setMsg("That didn’t work. Try again."); } };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="Share" onClick={(e) => e.stopPropagation()}>
        <h2>Share this plan <button onClick={onClose}>Close</button></h2>
        <div className="row" style={{ alignItems: "center" }}>
          <select aria-label="Invite role" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="editor">Can edit and save</option>
            <option value="viewer">Can view only</option>
          </select>
          <button className="primary" onClick={make}>Create invite link</button>
        </div>
        {link && <div><div className="linkbox" data-testid="invite-link">{link}</div><div className="row" style={{ marginTop: 6 }}><button onClick={() => copy(link)}>Copy link</button></div></div>}
        <div className="note">Each link works once and expires in 14 days. The person signs in, opens the link, and is added with this access.</div>
        {msg && <div className="note" role="status">{msg}</div>}
        {data && (
          <table className="tbl">
            <thead><tr><th>Person</th><th>Access</th><th /></tr></thead>
            <tbody>
              {data.members.map((m) => (
                <tr key={m.user_id}>
                  <td>{m.display_name || m.user_id}</td>
                  <td>{m.role === "owner" ? "Owner" : (
                    <select aria-label={`Access for ${m.display_name || m.user_id}`} value={m.role} onChange={(e) => act(() => api.setRole(planId, m.user_id, e.target.value))}>
                      <option value="editor">Editor</option><option value="viewer">Viewer</option>
                    </select>)}</td>
                  <td>{m.role !== "owner" && <button onClick={() => act(() => api.removeMember(planId, m.user_id))}>Remove</button>}</td>
                </tr>
              ))}
              {data.invites.map((i) => (
                <tr key={i.token}>
                  <td colSpan={2}>Pending invite · {i.role} · expires {fmtDate(i.expires_at)}</td>
                  <td><button onClick={() => copy(url(i.token))}>Copy</button> <button onClick={() => act(() => api.deleteInvite(planId, i.token))}>Revoke</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

/** Named layers. Arrows sit on a layer, and layers can be shown or hidden above the plan. All edits go through edit(fn) on the layout state. */
export function LayersPanel({ cur, edit, canEdit, onClose }) {
  const layers = layersOf(cur);
  const [ln, setLn] = useState("");
  const countL = (id) => (cur.callouts || []).filter((c) => c.layer === id).length;
  const [sure, setSure] = useState(null);
  const rename = (id, name) => edit((s) => ({ ...s, layers: layersOf(s).map((x) => (x.id === id ? { ...x, name } : x)) }));
  const drop = (id) => edit((s) => {
    const rest = layersOf(s).filter((x) => x.id !== id), n = { ...s, callouts: (s.callouts || []).filter((c) => c.layer !== id) };
    if (!n.callouts.length) delete n.callouts;
    if (rest.length) n.layers = rest; else delete n.layers;
    return n;
  });
  const addLayer = () => { const name = ln.trim(); if (!name) return; edit((s) => ({ ...s, layers: [...layersOf(s), { id: uid("l"), name }] })); setLn(""); };
  const onEnter = (f) => (e) => { if (e.key === "Enter") f(); };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal wide" role="dialog" aria-label="Layers" onClick={(e) => e.stopPropagation()}>
        <h2>Layers <button onClick={onClose}>Close</button></h2>
        {!canEdit && <div className="note">You can look, but only editors can change layers.</div>}
        <div className="note">Every arrow you draw sits on one layer. Use the layer buttons above the plan to show or hide a layer. Layer names carry into the DXF export.</div>
        <table className="tbl"><tbody>
          {layers.map((l) => (
            <tr key={l.id}>
              <td><input aria-label="Layer name" key={l.id + l.name} defaultValue={l.name} maxLength={60} disabled={!canEdit}
                onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== l.name) rename(l.id, v); else e.target.value = l.name; }}
                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></td>
              <td className="note">{countL(l.id)} arrow{countL(l.id) === 1 ? "" : "s"}</td>
              <td>{sure === l.id
                ? <span className="confirm">{countL(l.id) ? `Delete it and its ${countL(l.id)} arrow${countL(l.id) === 1 ? "" : "s"}?` : "Delete?"} <button onClick={() => { drop(l.id); setSure(null); }}>Yes</button> <button onClick={() => setSure(null)}>No</button></span>
                : <button disabled={!canEdit} onClick={() => setSure(l.id)}>Delete</button>}</td>
            </tr>
          ))}
        </tbody></table>
        <div className="addrow">
          <input aria-label="New layer name" placeholder="New layer name" value={ln} maxLength={60} disabled={!canEdit} onChange={(e) => setLn(e.target.value)} onKeyDown={onEnter(addLayer)} />
          <button className="primary" disabled={!canEdit || !ln.trim()} onClick={addLayer}>Add layer</button>
        </div>
      </div>
    </div>
  );
}
