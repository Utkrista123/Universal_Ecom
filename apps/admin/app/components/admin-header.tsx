import { logout, switchStore } from '../actions';
import type { AdminProfile } from '../../lib/session';

export function AdminHeader({ profile }: { profile: AdminProfile }) {
  const canSwitch = profile.memberships.length > 1;
  return (
    <header className="admin-topbar">
      <div>
        <p className="admin-eyebrow">Merchant admin</p>
        <p className="admin-store-name">{profile.activeStore?.name ?? 'Choose a store'}</p>
      </div>
      <div className="admin-topbar-actions">
        {canSwitch && (
          <form action={switchStore}>
            <label className="sr-only" htmlFor="store-switcher">
              Switch store
            </label>
            <select
              id="store-switcher"
              name="storeId"
              className="admin-select"
              defaultValue={profile.activeStore?.id ?? ''}
              required
            >
              <option value="" disabled>
                Switch store
              </option>
              {profile.memberships
                .filter((membership) => membership.storeStatus === 'ACTIVE')
                .map((membership) => (
                  <option key={membership.storeId} value={membership.storeId}>
                    {membership.name}
                  </option>
                ))}
            </select>
            <button className="admin-button admin-button-primary" type="submit">
              Switch
            </button>
          </form>
        )}
        <span className="admin-email">{profile.email}</span>
        <form action={logout}>
          <button className="admin-button admin-button-secondary" type="submit">
            Log out
          </button>
        </form>
      </div>
    </header>
  );
}
