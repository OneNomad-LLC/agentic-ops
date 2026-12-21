import { useRef, type ReactNode } from "react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronRight, MoreHorizontal, type LucideIcon } from "lucide-react";
import { cn } from "../../lib/cn";

interface Action {
  label: string;
  /** An icon, or a colour for a dot. */
  icon: LucideIcon | string;
  run: () => void;
  danger?: boolean;
  /** Ticked, as one choice of several. */
  on?: boolean;
}

interface Submenu {
  label: string;
  icon: LucideIcon;
  actions: Action[];
}

type Entry = Action | Submenu;

/** What a menu holds, in groups with a line between them. Whatever does not apply is false. */
export type Menu = (Entry | false)[][];

/** What was under the pointer. */
export interface Spot {
  selected: string;
  link: string | null;
}

const contentCls = "z-[60] min-w-[180px] max-w-[280px] rounded-xl border border-line bg-panel p-1 shadow-xl";
const itemCls =
  "flex cursor-default select-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-ink-soft outline-none data-[highlighted]:bg-hover data-[highlighted]:text-ink data-[state=open]:bg-hover data-[state=open]:text-ink";
const dangerCls = "text-bad-ink data-[highlighted]:bg-bad-bg data-[highlighted]:text-bad-ink";

// Both menus are made of the same parts.
type Parts = Pick<typeof DropdownMenu, "Item" | "Portal" | "Separator" | "Sub" | "SubContent" | "SubTrigger">;

function Mark({ icon: Icon }: { icon: Action["icon"] }) {
  if (typeof Icon !== "string") return <Icon className="h-3.5 w-3.5 shrink-0" />;
  return (
    <span className="grid h-3.5 w-3.5 shrink-0 place-items-center">
      <span className="h-2 w-2 rounded-full" style={{ background: Icon }} />
    </span>
  );
}

interface ItemsProps {
  parts: Parts;
  menu: Menu;
  pick: (run: () => void) => void;
}

function Items({ parts, menu, pick }: ItemsProps) {
  const groups = menu.map((group) => group.filter((entry) => entry !== false)).filter((group) => group.length > 0);
  const action = ({ label, icon, run, danger, on }: Action) => (
    <parts.Item key={label} onSelect={() => pick(run)} className={cn(itemCls, danger && dangerCls)}>
      <Mark icon={icon} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {on && <Check className="h-3.5 w-3.5 shrink-0 text-accent-ink" />}
    </parts.Item>
  );
  return groups.map((group, i) => (
    <div key={i} role="group">
      {i > 0 && <parts.Separator className="mx-1 my-1 h-px bg-line" />}
      {group.map((entry) =>
        "run" in entry ? (
          action(entry)
        ) : (
          <parts.Sub key={entry.label}>
            <parts.SubTrigger className={itemCls}>
              <entry.icon className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
            </parts.SubTrigger>
            <parts.Portal>
              <parts.SubContent sideOffset={6} alignOffset={-5} className={contentCls}>
                {entry.actions.map(action)}
              </parts.SubContent>
            </parts.Portal>
          </parts.Sub>
        ),
      )}
    </div>
  ));
}

/** Only drawn while the menu is open, so a list of rows does not work out every row's menu. */
const Later = ({ menu, ...rest }: Omit<ItemsProps, "menu"> & { menu: () => Menu }) => <Items {...rest} menu={menu()} />;

/** What is picked happens once the menu is gone, because until then it holds on to the keyboard, which a dialog needs. */
function usePicked() {
  const picked = useRef<(() => void) | null>(null);
  return {
    pick: (run: () => void) => (picked.current = run),
    onCloseAutoFocus: () => {
      const run = picked.current;
      picked.current = null;
      if (run) setTimeout(run);
    },
  };
}

/** Gives one element a menu of its own on a right click. While it is open the element has data-state="open". */
export function RightClick({ menu, children }: { menu: (spot: Spot) => Menu; children: ReactNode }) {
  const { pick, onCloseAutoFocus } = usePicked();
  const spot = useRef<Spot>({ selected: "", link: null });
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        asChild
        onContextMenu={(e) => {
          const under = e.target instanceof Element ? e.target.closest("a") : null;
          spot.current = { selected: window.getSelection()?.toString().trim() ?? "", link: under?.href ?? null };
        }}
      >
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content onCloseAutoFocus={onCloseAutoFocus} className={contentCls}>
          <Later parts={ContextMenu as Parts} pick={pick} menu={() => menu(spot.current)} />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

/** The same menu behind a button. */
export function MoreMenu({ menu }: { menu: () => Menu }) {
  const { pick, onCloseAutoFocus } = usePicked();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button title="More" className="rounded-lg p-1.5 text-ink-soft hover:bg-hover hover:text-ink">
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} onCloseAutoFocus={onCloseAutoFocus} className={contentCls}>
          <Later parts={DropdownMenu} pick={pick} menu={menu} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
