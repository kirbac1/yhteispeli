'use client';

import { useState } from 'react';
import { roles, type Member, type Members, type Role } from '@yhteispeli/contracts';
import { ErrorNote, Load, Shell } from '../../components/ui';
import { api, refreshSession, useLoad, type Loaded } from '../../lib/api';
import { useT } from '../../lib/i18n';

export default function Page() {
  return (
    <Shell>
      <People />
    </Shell>
  );
}

function People() {
  const members = useLoad(() => api<Members>('/members'), []);
  return <Load state={members}>{(data) => <PeopleView data={data} state={members} />}</Load>;
}

function PeopleView({ data, state }: { data: Members; state: Loaded<Members> }) {
  const all = useT();
  const t = all.people;
  const [error, setError] = useState<unknown>();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>(data.roles[data.roles.length - 1]!);
  const [busy, setBusy] = useState(false);

  // Returns whether the change went through, so the form keeps what was typed when it did not.
  async function run(change: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError(undefined);
    try {
      await change();
      // The change may have been to the signed-in person's own role.
      if (!(await refreshSession()).active.permissions.includes('members:manage')) return true;
      state.reload();
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const save = (member: Pick<Member, 'email' | 'role' | 'categories'>) =>
    run(() => api('/members', { method: 'PUT', body: member }));

  const remove = (member: Member) => {
    if (!window.confirm(t.removeConfirm(member.name, data.organization.name))) return;
    run(() => api(`/members/${member.userId}`, { method: 'DELETE' }));
  };

  return (
    <>
      <div className="row heading">
        <h1>{t.title(data.organization.name)}</h1>
      </div>
      <p className="muted">{t.intro}</p>

      <ErrorNote error={error} />

      <table>
        <thead>
          <tr>
            <th>{t.name}</th>
            <th>{t.email}</th>
            <th>{t.role}</th>
            {data.categories.length > 0 && <th>{t.categories}</th>}
            <th />
          </tr>
        </thead>
        <tbody>
          {data.members.map((m) => (
            <tr key={m.userId}>
              <td>
                <b>{m.name}</b>
              </td>
              <td className="muted">{m.email}</td>
              <td>
                <select
                  aria-label={t.roleOf(m.name)}
                  value={m.role}
                  disabled={busy}
                  onChange={(e) => save({ email: m.email, role: e.target.value as Role, categories: null })}
                >
                  {data.roles.map((r) => (
                    <option key={r} value={r}>
                      {all.roles[r]}
                    </option>
                  ))}
                </select>
              </td>
              {data.categories.length > 0 && (
                <td>
                  {m.role === 'category_manager' ? (
                    <Categories
                      all={data.categories}
                      value={m.categories}
                      disabled={busy}
                      onChange={(categories) => save({ email: m.email, role: m.role, categories })}
                    />
                  ) : (
                    <span className="muted small">{t.all}</span>
                  )}
                </td>
              )}
              <td className="num">
                <button className="danger" disabled={busy} onClick={() => remove(m)}>
                  {t.remove}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <form
        className="panel accent"
        onSubmit={(e) => {
          e.preventDefault();
          // No categories: adding someone already here keeps their category limit.
          run(() => api('/members', { method: 'PUT', body: { email, role } })).then((ok) => ok && setEmail(''));
        }}
      >
        <h2>{t.add}</h2>
        <div className="actions people-add" style={{ marginTop: 0 }}>
          <label className="field people-add-email">
            {t.email}
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.test" />
          </label>
          <label className="field people-add-role">
            {t.role}
            <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {data.roles.map((r) => (
                <option key={r} value={r}>
                  {all.roles[r]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={busy} className="people-add-submit">
            {t.addButton}
          </button>
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>
          {t.addNote}
        </p>
      </form>

      <h2>{t.whatRolesCan}</h2>
      <table>
        <thead>
          <tr>
            <th>{t.role}</th>
            <th>{t.can}</th>
          </tr>
        </thead>
        <tbody>
          {data.roles.map((r) => (
            <tr key={r}>
              <td>
                <b>{all.roles[r]}</b>
              </td>
              <td className="muted">{(roles[data.organization.kind][r] ?? []).map((p) => all.permissions[p]).join(' · ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Categories({
  all,
  value,
  disabled,
  onChange,
}: {
  all: string[];
  value: string[] | null;
  disabled: boolean;
  onChange: (categories: string[] | null) => void;
}) {
  const names = useT().people.category;
  const label = (c: string) => names[c] ?? c;
  const chosen = new Set(value ?? all);
  return (
    <div className="regions">
      {all.map((c) => (
        <label key={c} className="check small">
          <input
            type="checkbox"
            disabled={disabled}
            checked={chosen.has(c)}
            onChange={() => {
              const next = new Set(chosen);
              if (next.has(c)) next.delete(c);
              else next.add(c);
              if (next.size === 0) return; // A category manager keeps at least one category.
              // Every category ticked means no limit.
              onChange(next.size === all.length ? null : [...next]);
            }}
          />
          {label(c)}
        </label>
      ))}
    </div>
  );
}
