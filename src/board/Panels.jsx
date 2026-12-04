import React, { useEffect, useState } from "react";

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
const SURF = { floor: "Floor", wall: "Wall", ceiling: "Ceiling" };

/** Named layers and named finishes (for floors, walls and ceilings). All edits go through edit(fn) on the layout state. */
export function LayersPanel({ cur, edit, canEdit, onClose }) {
  const layers = cur.layers || [], finishes = cur.finishes || [];
  const [ln, setLn] = useState("");
  const [fn, setFn] = useState(""), [fs, setFs] = useState("floor"), [fc, setFc] = useState("#b08968");
  const countL = (id) => Object.values(cur.lyr || {}).filter((v) => v === id).length;
  const countF = (id) => Object.values(cur.fin || {}).filter((v) => v === id).length;
  const patchList = (key, id, patch) => edit((s) => ({ ...s, [key]: (s[key] || []).map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  const drop = (key, map, id) => edit((s) => {
    const n = { ...s, [key]: (s[key] || []).filter((x) => x.id !== id) }; if (!n[key].length) delete n[key];
    const m = {}; for (const k in s[map] || {}) if (s[map][k] !== id) m[k] = s[map][k];
    if (Object.keys(m).length) n[map] = m; else delete n[map];
    return n;
  });
  const addLayer = () => { const name = ln.trim(); if (!name) return; edit((s) => ({ ...s, layers: [...(s.layers || []), { id: uid("l"), name }] })); setLn(""); };
  const addFinish = () => { const name = fn.trim(); if (!name) return; edit((s) => ({ ...s, finishes: [...(s.finishes || []), { id: uid("f"), name, surface: fs, color: fc }] })); setFn(""); };
  const onEnter = (f) => (e) => { if (e.key === "Enter") f(); };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal wide" role="dialog" aria-label="Layers and finishes" onClick={(e) => e.stopPropagation()}>
        <h2>Layers and finishes <button onClick={onClose}>Close</button></h2>
        {!canEdit && <div className="note">You can look, but only editors can change layers and finishes.</div>}

        <h3>Layers</h3>
        <div className="note">Name a layer (for example “Electrical” or “Flooring”), then put items on it from the inspector. Layers can be shown or hidden above the plan, and they become layers in the DXF export.</div>
        <table className="tbl"><tbody>
          {layers.map((l) => (
            <tr key={l.id}>
              <td><input aria-label="Layer name" key={l.id + l.name} defaultValue={l.name} maxLength={60} disabled={!canEdit}
                onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== l.name) patchList("layers", l.id, { name: v }); else e.target.value = l.name; }}
                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></td>
              <td className="note">{countL(l.id)} item{countL(l.id) === 1 ? "" : "s"}</td>
              <td><button disabled={!canEdit} onClick={() => drop("layers", "lyr", l.id)}>Delete</button></td>
            </tr>
          ))}
          {!layers.length && <tr><td className="note">No layers yet.</td></tr>}
        </tbody></table>
        <div className="addrow">
          <input aria-label="New layer name" placeholder="New layer name" value={ln} maxLength={60} disabled={!canEdit} onChange={(e) => setLn(e.target.value)} onKeyDown={onEnter(addLayer)} />
          <button className="primary" disabled={!canEdit || !ln.trim()} onClick={addLayer}>Add layer</button>
        </div>

        <h3>Finishes</h3>
        <div className="note">A finish has a name, a surface (floor, wall or ceiling) and a color. Apply one to a wall or to a floor or ceiling area from the inspector. “Add floor” and “Add ceiling” in the toolbar draw those areas.</div>
        <table className="tbl"><tbody>
          {finishes.map((f) => (
            <tr key={f.id}>
              <td><input aria-label="Finish name" key={f.id + f.name} defaultValue={f.name} maxLength={60} disabled={!canEdit}
                onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== f.name) patchList("finishes", f.id, { name: v }); else e.target.value = f.name; }}
                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></td>
              <td><select aria-label="Surface" value={f.surface} disabled={!canEdit || countF(f.id) > 0} title={countF(f.id) ? "In use, so the surface can’t change" : undefined} onChange={(e) => patchList("finishes", f.id, { surface: e.target.value })}>
                {Object.entries(SURF).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
              <td><input type="color" aria-label="Color" value={f.color} disabled={!canEdit} onChange={(e) => patchList("finishes", f.id, { color: e.target.value })} /></td>
              <td className="note">{countF(f.id)} used</td>
              <td><button disabled={!canEdit} onClick={() => drop("finishes", "fin", f.id)}>Delete</button></td>
            </tr>
          ))}
          {!finishes.length && <tr><td className="note">No finishes yet.</td></tr>}
        </tbody></table>
        <div className="addrow">
          <input aria-label="New finish name" placeholder="New finish name, e.g. Oak plank" value={fn} maxLength={60} disabled={!canEdit} onChange={(e) => setFn(e.target.value)} onKeyDown={onEnter(addFinish)} />
          <select aria-label="New finish surface" value={fs} disabled={!canEdit} onChange={(e) => setFs(e.target.value)}>{Object.entries(SURF).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <input type="color" aria-label="New finish color" value={fc} disabled={!canEdit} onChange={(e) => setFc(e.target.value)} />
          <button className="primary" disabled={!canEdit || !fn.trim()} onClick={addFinish}>Add finish</button>
        </div>
      </div>
    </div>
  );
}
