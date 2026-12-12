import { redirect } from "next/navigation";
import { requireManager } from "@getmed/core/auth";
import { AppShell } from "@/components/app-shell";

export const dynamic = "force-dynamic";

export default async function ManagerLayout({ children }: { children: React.ReactNode }) {
  let ctx: Awaited<ReturnType<typeof requireManager>>;
  try {
    ctx = await requireManager();
  } catch {
    redirect("/login");
  }
  return <AppShell managerName={ctx.manager.name}>{children}</AppShell>;
}
