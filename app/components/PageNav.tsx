// Top navigation shared by the dashboard pages. Every tab shows its dashboard-card icon
// next to its name; the open page is highlighted.

type PageKey = "catalog" | "inconsistencies" | "sales" | "duplicata";

// Icons and colours match the cards on /dashboard.
// The four-squares Dashboard icon (also used beside the title on /dashboard).
export const DASHBOARD_ICON_PATH =
  "M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z";

const ITEMS: { key: PageKey | "dashboard"; href: string; label: string; color?: string; path?: string }[] = [
  {
    key: "dashboard",
    href: "/dashboard",
    label: "Dashboard",
    color: "text-zinc-500",
    path: DASHBOARD_ICON_PATH,
  },
  {
    key: "catalog",
    href: "/dashboard/catalog",
    label: "Estoque",
    color: "text-zinc-700",
    path: "M3 10h18M3 14h18M10 3v18M14 3v18",
  },
  {
    key: "inconsistencies",
    href: "/dashboard/inconsistencies",
    label: "Inconsistências",
    color: "text-amber-600",
    path: "M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z",
  },
  {
    key: "sales",
    href: "/dashboard/sales",
    label: "Vendas",
    color: "text-emerald-600",
    path: "M2.25 18L9 11.25l4.306 4.307a11.95 11.95 0 015.814-5.519l2.74-1.22m0 0l-5.94-2.28m5.94 2.28l-2.28 5.941",
  },
  {
    key: "duplicata",
    href: "/dashboard/duplicata",
    label: "Duplicata",
    color: "text-sky-600",
    path: "M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z",
  },
];

function Icon({ path, color }: { path: string; color?: string }) {
  return (
    <svg
      className={`h-4 w-4 shrink-0 ${color ?? ""}`}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={1.5}
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d={path} />
    </svg>
  );
}

export default function PageNav({ active }: { active: PageKey }) {
  return (
    <nav className="flex items-center gap-1 text-sm">
      {ITEMS.map((item) =>
        item.key === active ? (
          <span
            key={item.key}
            aria-current="page"
            className="flex items-center gap-1.5 rounded-md bg-zinc-100 px-2.5 py-1.5 font-medium text-zinc-900"
          >
            {item.path && <Icon path={item.path} color={item.color} />}
            {item.label}
          </span>
        ) : (
          <a
            key={item.key}
            href={item.href}
            className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 transition-colors"
          >
            {item.path && <Icon path={item.path} color={item.color} />}
            {item.label}
          </a>
        )
      )}
    </nav>
  );
}
