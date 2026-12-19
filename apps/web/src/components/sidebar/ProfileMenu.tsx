import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { LogOut, Menu, Settings } from "lucide-react";
import { authClient } from "../../auth/client";
import { useSnapshot } from "../../hooks/useSnapshot";
import { BACKEND_MODE } from "../../state/backend";
import { useUi } from "../../state/ui";

const menuItem =
  "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-ink-soft outline-none data-[highlighted]:bg-hover data-[highlighted]:text-ink";

interface Person {
  name: string;
  detail: string;
  image?: string | null;
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? "?";
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  return (first.charAt(0) + (last?.charAt(0) ?? "")).toUpperCase();
}

function Avatar({ person }: { person: Person }) {
  if (person.image) {
    return <img src={person.image} alt="" referrerPolicy="no-referrer" className="h-7 w-7 shrink-0 rounded-full object-cover" />;
  }
  return (
    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-chip text-[11px] font-semibold text-ink-soft">
      {initials(person.name || person.detail)}
    </span>
  );
}

function ProfileButton({ person, onSignOut }: { person: Person; onSignOut?: () => void }) {
  const setSettingsTab = useUi((s) => s.setSettingsTab);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-hover focus-visible:bg-hover data-[state=open]:bg-hover">
          <Avatar person={person} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-medium text-ink">{person.name || person.detail}</span>
            {person.name && <span className="block truncate text-[11px] text-ink-faint">{person.detail}</span>}
          </span>
          <Menu aria-label="Account menu" className="h-4 w-4 shrink-0 text-ink-soft" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="start"
          sideOffset={6}
          className="z-50 w-[var(--radix-dropdown-menu-trigger-width)] rounded-xl border border-line bg-panel p-1 shadow-xl"
        >
          <DropdownMenu.Item className={menuItem} onSelect={() => setSettingsTab("agents")}>
            <Settings className="h-3.5 w-3.5" /> Settings
          </DropdownMenu.Item>
          {onSignOut && (
            <>
              <DropdownMenu.Separator className="my-1 h-px bg-line" />
              <DropdownMenu.Item className={menuItem} onSelect={onSignOut}>
                <LogOut className="h-3.5 w-3.5" /> Sign out
              </DropdownMenu.Item>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function SignedInProfile() {
  const user = authClient.useSession().data?.user;
  if (!user) return null;
  return (
    <ProfileButton
      person={{ name: user.name, detail: user.email, image: user.image }}
      onSignOut={() => void authClient.signOut()}
    />
  );
}

/** The sample-data build has no sign-in, so it shows the sample profile with no way to sign out. */
function SampleProfile() {
  const snap = useSnapshot();
  return <ProfileButton person={{ name: snap?.workspace.profile.name ?? "", detail: "Sample data" }} />;
}

export const ProfileMenu = BACKEND_MODE === "remote" ? SignedInProfile : SampleProfile;
