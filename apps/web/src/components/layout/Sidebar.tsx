import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, matchPath, useLocation } from "react-router-dom";
import { useSyncExternalStore } from "react";
import { useAppData } from "../../lib/appData";
import { liveStatus, onLiveStatus } from "../../lib/live";
import { toggleSidebar, useSidebar } from "../../lib/sidebar";
import { FocusPill } from "../focus/FocusPill";
import { ProjectMark } from "../project/ProjectMark";
import { Icon, type IconName } from "../ui/Icon";
import { SidebarTip, tipProps } from "./SidebarTip";
import { UpdateButton } from "./UpdateButton";
import "./layout.css";

const OPEN_KEY = "taskbook_sidebar_projects_open_v1";

function readOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}

interface SidebarProps {
  onNewTask: () => void;
  onSearch: () => void;
}

/**
 * Navigation, Planner-style: brand with the collapse button at its right,
 * New task and Search, the views, the projects list (collapsible), and at
 * the bottom the running focus session, the desktop app's update button
 * (when there is one) and settings. Collapsed (by choice, or in a narrow window) it shows icons
 * only; labels stay for screen readers and show in a bubble beside the icon
 * on hover or keyboard focus (SidebarTip). Collapsed by
 * choice, the collapse button takes the brand's place to expand it again.
 */
export function Sidebar({ onNewTask, onSearch }: SidebarProps) {
  const { pathname } = useLocation();
  const app = useAppData();
  const [projectsOpen, setProjectsOpen] = useState(readOpen);
  const { collapsed, forced } = useSidebar();
  const asideRef = useRef<HTMLElement>(null);
  const tip = (label: string) => tipProps(collapsed, label);
  const status = useSyncExternalStore(
    onLiveStatus,
    liveStatus,
    () => "offline",
  );
  const projectId = matchPath("/projects/:id/*", pathname)?.params.id;

  const openCount = app.projects.reduce(
    (n, p) => n + p.counts.overdue + p.counts.dueToday,
    0,
  );
  const overdue = app.projects.reduce((n, p) => n + p.counts.overdue, 0);
  const visibleProjects = app.projects.filter((p) => p.status !== "archived");

  const toggleProjects = () => {
    const next = !projectsOpen;
    setProjectsOpen(next);
    try {
      localStorage.setItem(OPEN_KEY, next ? "1" : "0");
    } catch {
      // Storage blocked: the choice holds for this page.
    }
  };

  // The width is a root variable: the Mac app's title bar follows it too.
  useEffect(() => {
    const root = document.documentElement;
    if (collapsed) root.dataset.sidebar = "collapsed";
    else delete root.dataset.sidebar;
    return () => {
      delete root.dataset.sidebar;
    };
  }, [collapsed]);

  return (
    <aside
      ref={asideRef}
      className={"sidebar" + (collapsed ? " collapsed" : "")}
      aria-label="Sidebar"
    >
      <SidebarTip root={asideRef} enabled={collapsed} />
      <div className="sidebar-brand" {...(collapsed ? tip("Taskbook") : {})}>
        <Icon name="book" size={18} className="sidebar-brand-icon" />
        <span className="sidebar-label">Taskbook</span>
        {!forced && (
          <button
            type="button"
            className="sidebar-collapse"
            onClick={toggleSidebar}
            aria-label="Collapse sidebar"
            aria-pressed={collapsed}
            {...tip(collapsed ? "Expand sidebar ([)" : "Collapse sidebar ([)")}
          >
            <Icon name="panelLeft" size={16} />
          </button>
        )}
      </div>

      <div className="sidebar-quick">
        <button
          type="button"
          className="btn primary small sidebar-new"
          onClick={onNewTask}
          {...tip("New task (N)")}
        >
          <Icon name="plus" size={14} />
          <span className="sidebar-label">New task</span>
          <kbd className="kbd-on-accent">N</kbd>
        </button>
        <button
          type="button"
          className="sidebar-link sidebar-search"
          onClick={onSearch}
          {...tip("Search and commands (⌘K)")}
        >
          <Icon name="search" size={16} />
          <span className="sidebar-label">Search</span>
          <kbd>⌘K</kbd>
        </button>
      </div>

      <nav className="sidebar-nav" aria-label="Main">
        <NavLink
          to="/"
          icon="sun"
          label="Today"
          active={pathname === "/" || pathname === "/today"}
          collapsed={collapsed}
        >
          {openCount > 0 && (
            <span
              className={"sidebar-count" + (overdue ? " danger" : "")}
              aria-label={`${openCount} due or overdue`}
            >
              {openCount}
            </span>
          )}
        </NavLink>
        <NavLink
          to="/upcoming"
          icon="calendar"
          label="Upcoming"
          active={pathname === "/upcoming"}
          collapsed={collapsed}
        />
        <NavLink
          to="/someday"
          icon="cloud"
          label="Someday"
          active={pathname === "/someday"}
          collapsed={collapsed}
        />
        <NavLink
          to="/tasks"
          icon="list"
          label="All tasks"
          active={pathname === "/tasks"}
          collapsed={collapsed}
        />
        <NavLink
          to="/timeline"
          icon="timeline"
          label="Timeline"
          active={pathname === "/timeline"}
          collapsed={collapsed}
        />

        <div className="sidebar-section-row">
          <NavLink
            to="/projects"
            icon="folder"
            label="Projects"
            active={pathname === "/projects"}
            dim={!!projectId}
            collapsed={collapsed}
          />
          <button
            type="button"
            className={"sidebar-toggle" + (projectsOpen ? " open" : "")}
            aria-expanded={projectsOpen}
            aria-controls="sidebar-projects"
            aria-label={`${projectsOpen ? "Hide" : "Show"} projects`}
            title={`${projectsOpen ? "Hide" : "Show"} projects`}
            onClick={toggleProjects}
          >
            <Icon name="chevronRight" size={14} />
          </button>
        </div>
        {projectsOpen && (
          <ul
            id="sidebar-projects"
            className="sidebar-items"
            aria-label="Projects"
          >
            {visibleProjects.map((p) => {
              const active = p.id === projectId;
              return (
                <li key={p.id}>
                  <Link
                    to={`/projects/${p.id}`}
                    className={"sidebar-item" + (active ? " active" : "")}
                    aria-current={active ? "page" : undefined}
                    {...tip(p.name)}
                  >
                    <ProjectMark project={p} className="sidebar-mark" />
                    <span className="sidebar-item-label">{p.name}</span>
                    {p.counts.open > 0 && (
                      <span
                        className={
                          "sidebar-item-meta" +
                          (p.counts.overdue ? " danger" : "")
                        }
                        aria-label={`${p.counts.open} open`}
                      >
                        {p.counts.open}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        <NavLink
          to="/people"
          icon="users"
          label="People"
          active={pathname.startsWith("/people")}
          collapsed={collapsed}
        />
        <NavLink
          to="/templates"
          icon="template"
          label="Templates"
          active={pathname.startsWith("/templates")}
          collapsed={collapsed}
        />
        <NavLink
          to="/history"
          icon="history"
          label="History"
          active={pathname === "/history"}
          collapsed={collapsed}
        />
        <NavLink
          to="/trash"
          icon="trash"
          label="Trash"
          active={pathname === "/trash"}
          collapsed={collapsed}
        />
        <NavLink
          to="/achievements"
          icon="trophy"
          label="Achievements"
          active={pathname === "/achievements"}
          collapsed={collapsed}
        />
      </nav>

      <div className="sidebar-spacer" />

      <div className="sidebar-footer">
        <FocusPill />
        <UpdateButton />
        <NavLink
          to="/settings"
          icon="settings"
          label="Settings"
          active={pathname.startsWith("/settings")}
          collapsed={collapsed}
          small
        >
          <span
            className={`live-dot live-${status}`}
            title={
              status === "live"
                ? "Live updates on"
                : "Live updates reconnecting"
            }
            aria-label={status === "live" ? "Live" : "Reconnecting"}
          />
          <span className="version-label">v{app.version}</span>
        </NavLink>
      </div>
    </aside>
  );
}

function NavLink({
  to,
  icon,
  label,
  active,
  dim = false,
  small = false,
  collapsed,
  children,
}: {
  to: string;
  icon: IconName;
  label: string;
  active: boolean;
  dim?: boolean;
  small?: boolean;
  collapsed: boolean;
  children?: ReactNode;
}) {
  return (
    <Link
      to={to}
      className={
        "sidebar-link" +
        (active ? " active" : "") +
        (dim ? " section-active" : "") +
        (small ? " sidebar-footer-btn" : "")
      }
      aria-current={active ? "page" : undefined}
      {...tipProps(collapsed, label)}
    >
      <Icon name={icon} size={small ? 16 : 17} />
      <span className="sidebar-label">{label}</span>
      {children}
    </Link>
  );
}
