import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";

const links = [
  ["/dashboard", "Overview", "⌂"],
  ["/closet", "My closet", "▤"],
  ["/laundry", "Laundry", "◌"],
  ["/missing", "Missing items", "⌕"],
  ["/profile", "Preferences", "⚙"],
];

export function AppShell() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  async function logout() {
    await signOut();
    navigate("/login");
  }

  return (
    <div className="app-frame">
      <header className="app-topbar">
        <NavLink className="brand" to="/dashboard"><span className="brand-mark">w</span><span>Washday</span></NavLink>
        <nav className="top-nav" aria-label="Main navigation">
          {links.slice(0, 3).map(([to, label]) => <NavLink key={to} to={to} className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>{label}</NavLink>)}
        </nav>
        <div className="topbar-actions"><span className="space-chip">Personal space</span><span className="avatar">{user?.username?.[0]?.toUpperCase()}</span><button className="text-button" onClick={logout}>Sign out</button></div>
      </header>
      <main className="main-panel">
        <nav className="mobile-nav" aria-label="Mobile navigation">
          {links.map(([to, label, icon]) => <NavLink key={to} to={to} aria-label={label} title={label} className={({ isActive }) => `mobile-nav-link${isActive ? " active" : ""}`}>{icon}</NavLink>)}
        </nav>
        <div className="page-content"><Outlet /></div>
      </main>
    </div>
  );
}
