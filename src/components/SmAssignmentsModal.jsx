import React, { useMemo, useState } from 'react';
import { Check, Eye, Plus, Save, Search, Store, UserPlus, Users, X } from 'lucide-react';
import { replaceSmOutletAssignments, upsertMerchUser } from '../lib/merchData';

export function SmAssignmentsModal({
  open,
  onClose,
  merchUsers,
  smAssignments,
  outlets,
  customers,
  simulatedSmEmail,
  onSimulateSm,
  onDataUpdated,
}) {
  const [selectedEmail, setSelectedEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState('sm');
  const [savingUser, setSavingUser] = useState(false);

  // Outlet assignment filter state
  const [custFilter, setCustFilter] = useState('ALL');
  const [regionFilter, setRegionFilter] = useState('ALL');
  const [outletQuery, setOutletQuery] = useState('');
  const [draftOutletIds, setDraftOutletIds] = useState(() => new Set());
  const [savingAssign, setSavingAssign] = useState(false);
  const [feedback, setFeedback] = useState('');

  const regions = useMemo(() => {
    return [...new Set(outlets.map((o) => o.region).filter(Boolean))].sort();
  }, [outlets]);

  const assignmentCounts = useMemo(() => {
    const map = new Map();
    for (const a of smAssignments) {
      const em = a.sm_email.toLowerCase();
      map.set(em, (map.get(em) || 0) + 1);
    }
    return map;
  }, [smAssignments]);

  const selectedUser = useMemo(
    () => merchUsers.find((u) => u.email.toLowerCase() === selectedEmail.toLowerCase()) || null,
    [merchUsers, selectedEmail]
  );

  const filteredOutlets = useMemo(() => {
    const q = outletQuery.trim().toLowerCase();
    return outlets.filter((o) => {
      if (custFilter !== 'ALL' && String(o.customer_id) !== String(custFilter)) return false;
      if (regionFilter !== 'ALL' && (o.region || '') !== regionFilter) return false;
      if (!q) return true;
      return (
        o.name.toLowerCase().includes(q) ||
        o.customer_name.toLowerCase().includes(q) ||
        (o.region || '').toLowerCase().includes(q)
      );
    });
  }, [outlets, custFilter, regionFilter, outletQuery]);

  if (!open) return null;

  function pickUser(user) {
    const em = user.email.toLowerCase();
    setSelectedEmail(em);
    const assigned = smAssignments
      .filter((a) => a.sm_email.toLowerCase() === em)
      .map((a) => a.outlet_id);
    setDraftOutletIds(new Set(assigned));
    setFeedback('');
  }

  function toggleOutlet(oid) {
    setDraftOutletIds((prev) => {
      const next = new Set(prev);
      if (next.has(oid)) next.delete(oid);
      else next.add(oid);
      return next;
    });
  }

  function selectAllFiltered() {
    setDraftOutletIds((prev) => {
      const next = new Set(prev);
      for (const o of filteredOutlets) next.add(o.id);
      return next;
    });
  }

  function clearAllFiltered() {
    setDraftOutletIds((prev) => {
      const next = new Set(prev);
      for (const o of filteredOutlets) next.delete(o.id);
      return next;
    });
  }

  async function handleAddUser(e) {
    e.preventDefault();
    if (!newEmail.trim()) return;
    setSavingUser(true);
    setFeedback('');
    try {
      const created = await upsertMerchUser({
        email: newEmail,
        name: newName,
        merchRole: newRole,
        canViewAnalysis: newRole !== 'sm',
      });
      setNewName('');
      setNewEmail('');
      await onDataUpdated();
      pickUser(created);
      setFeedback(`Saved ${created.name} (${created.merch_role.toUpperCase()}).`);
    } catch (err) {
      setFeedback(err.message);
    } finally {
      setSavingUser(false);
    }
  }

  async function handleSaveAssignments() {
    if (!selectedUser) return;
    setSavingAssign(true);
    setFeedback('');
    try {
      const { assignedCount } = await replaceSmOutletAssignments(
        selectedUser.email,
        selectedUser.name,
        [...draftOutletIds]
      );
      await onDataUpdated();
      setFeedback(`Assigned ${assignedCount} outlets to ${selectedUser.name}.`);
    } catch (err) {
      setFeedback(err.message);
    } finally {
      setSavingAssign(false);
    }
  }

  return (
    <div className="mh-modal-backdrop" onClick={onClose}>
      <div className="mh-modal" onClick={(e) => e.stopPropagation()}>
        <div className="mh-modal-head">
          <div className="mh-head-with-icon">
            <div className="mh-title-badge is-fast">
              <Users size={18} />
            </div>
            <div>
              <h3>SM Outlet Division &amp; Page Access</h3>
              <p>
                Assign which Sales Merchandiser handles which outlets, and control who can view the
                Analysis page.
              </p>
            </div>
          </div>
          <button type="button" className="mh-icon-close" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {feedback && <div className="mh-modal-feedback">{feedback}</div>}

        <div className="mh-modal-body">
          {/* Left pane: Users list + Add User form */}
          <div className="mh-modal-left">
            <form className="mh-add-user-form" onSubmit={handleAddUser}>
              <div className="mh-subhead">
                <UserPlus size={14} /> Add MerchHub User
              </div>
              <input
                type="text"
                placeholder="Name (e.g. Ali SM)"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                required
              />
              <input
                type="email"
                placeholder="MainApp login email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                required
              />
              <div className="mh-add-row">
                <select value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                  <option value="sm">SM (Entry Only)</option>
                  <option value="analyst">Analyst (Entry + Analysis)</option>
                  <option value="superadmin">Superadmin (Full)</option>
                </select>
                <button type="submit" className="mh-btn mh-btn-green" disabled={savingUser}>
                  <Plus size={14} /> Add
                </button>
              </div>
            </form>

            <div className="mh-user-list">
              <div className="mh-subhead">Registered Users ({merchUsers.length})</div>
              {merchUsers.map((u) => {
                const em = u.email.toLowerCase();
                const isSel = em === selectedEmail.toLowerCase();
                const count = assignmentCounts.get(em) || 0;
                return (
                  <div
                    key={u.id}
                    className={`mh-user-row ${isSel ? 'is-selected' : ''}`}
                    onClick={() => pickUser(u)}
                    role="button"
                    tabIndex={0}
                  >
                    <div>
                      <div className="mh-user-name">{u.name}</div>
                      <div className="mh-user-email">{u.email}</div>
                    </div>
                    <div className="mh-user-tags">
                      <span
                        className={`mh-role-tag ${
                          u.merch_role === 'sm' ? 'is-sm' : 'is-admin'
                        }`}
                      >
                        {u.merch_role === 'sm'
                          ? 'SM · Form Only'
                          : u.merch_role === 'analyst'
                          ? 'Analyst'
                          : 'Superadmin'}
                      </span>
                      {u.merch_role === 'sm' && (
                        <span className="mh-assign-count">{count} outlets</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right pane: Outlet assignment picker */}
          <div className="mh-modal-right">
            {!selectedUser ? (
              <div className="mh-modal-placeholder">
                <Store size={28} />
                <p>Select a user on the left to assign outlets or preview their SM view.</p>
              </div>
            ) : (
              <>
                <div className="mh-assign-head">
                  <div>
                    <strong>{selectedUser.name}</strong>
                    <span>
                      {selectedUser.email} · {draftOutletIds.size} outlets selected
                    </span>
                  </div>
                  <div className="mh-assign-head-btns">
                    {selectedUser.merch_role === 'sm' && (
                      <button
                        type="button"
                        className={`mh-btn mh-btn-sm ${
                          simulatedSmEmail === selectedUser.email.toLowerCase()
                            ? 'mh-btn-apricot'
                            : 'mh-btn-outline'
                        }`}
                        onClick={() => {
                          onSimulateSm(
                            simulatedSmEmail === selectedUser.email.toLowerCase()
                              ? ''
                              : selectedUser.email.toLowerCase()
                          );
                          onClose();
                        }}
                      >
                        <Eye size={13} />
                        {simulatedSmEmail === selectedUser.email.toLowerCase()
                          ? 'Exit SM Preview'
                          : 'Preview as SM'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="mh-btn mh-btn-green mh-btn-sm"
                      onClick={handleSaveAssignments}
                      disabled={savingAssign}
                    >
                      <Save size={13} />
                      {savingAssign ? 'Saving...' : 'Save Outlets'}
                    </button>
                  </div>
                </div>

                <div className="mh-assign-filters">
                  <div className="mh-search-inline">
                    <Search size={14} />
                    <input
                      type="text"
                      placeholder="Filter outlets..."
                      value={outletQuery}
                      onChange={(e) => setOutletQuery(e.target.value)}
                    />
                  </div>
                  <select
                    className="mh-select-sm"
                    value={custFilter}
                    onChange={(e) => setCustFilter(e.target.value)}
                  >
                    <option value="ALL">All Customers</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <select
                    className="mh-select-sm"
                    value={regionFilter}
                    onChange={(e) => setRegionFilter(e.target.value)}
                  >
                    <option value="ALL">All Regions</option>
                    {regions.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="mh-bulk-bar">
                  <span>{filteredOutlets.length} outlets shown</span>
                  <div>
                    <button type="button" className="mh-text-btn" onClick={selectAllFiltered}>
                      Select all shown
                    </button>
                    <button
                      type="button"
                      className="mh-text-btn is-muted"
                      onClick={clearAllFiltered}
                    >
                      Unselect shown
                    </button>
                  </div>
                </div>

                <div className="mh-outlet-checklist">
                  {filteredOutlets.slice(0, 150).map((o) => {
                    const checked = draftOutletIds.has(o.id);
                    return (
                      <label
                        key={o.id}
                        className={`mh-check-item ${checked ? 'is-checked' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOutlet(o.id)}
                        />
                        <span className="mh-check-box">{checked && <Check size={12} />}</span>
                        <span className="mh-check-text">
                          <strong>{o.name}</strong>
                          <small>
                            {o.customer_name}
                            {o.region ? ` · ${o.region}` : ''}
                          </small>
                        </span>
                      </label>
                    );
                  })}
                  {filteredOutlets.length > 150 && (
                    <div className="mh-dropdown-more">
                      Showing 150 of {filteredOutlets.length} outlets — filter by Customer or Region
                      to narrow down.
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
