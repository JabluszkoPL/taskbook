import { Link } from "react-router-dom";
import { Icon, type IconName } from "./Icon";

export interface ViewDef<T extends string> {
  id: T;
  label: string;
  icon: IconName;
}

interface ViewTabsProps<T extends string> {
  /** The page's own path, e.g. `/projects/p1`. The first view lives there. */
  base: string;
  views: readonly ViewDef<T>[];
  current: T;
  label: string;
}

/**
 * The tab row under a page header (a project's List, Board, Calendar...).
 * Real links, so each view has a URL; the current one has aria-current.
 */
export function ViewTabs<T extends string>({
  base,
  views,
  current,
  label,
}: ViewTabsProps<T>) {
  const first = views[0]?.id;
  return (
    <nav className="view-tabs" aria-label={label}>
      {views.map((v) => {
        const active = v.id === current;
        return (
          <Link
            key={v.id}
            to={v.id === first ? base : `${base}/${v.id}`}
            className={"view-tab" + (active ? " active" : "")}
            aria-current={active ? "page" : undefined}
          >
            <Icon name={v.icon} size={15} />
            <span>{v.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
