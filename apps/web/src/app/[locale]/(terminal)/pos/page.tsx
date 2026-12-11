import { getSessionUser } from "@/lib/api";
import { hasPermission } from "@/lib/rbac";
import { loadPosBootstrap } from "@/lib/pos-bootstrap";
import { setRequestLocale } from "next-intl/server";
import { PosTerminalClient } from "./pos-terminal-client";
import { redirect } from "next/navigation";

export default async function PosPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const user = await getSessionUser();
  if (!user) return null;
  if (!user.hotelId) {
    redirect(
      user.accountType === "GROUP"
        ? `/${locale}/group/dashboard`
        : `/${locale}/login`
    );
  }

  const canDiscount =
    user.roleCode === "ADMIN" ||
    user.roleCode === "GROUP_ADMIN" ||
    hasPermission(user, "pos.discount");
  const canCreateProduct =
    user.roleCode === "ADMIN" ||
    user.roleCode === "GROUP_ADMIN" ||
    hasPermission(user, "products.create");

  const bootstrap = await loadPosBootstrap(user.hotelId, {
    canDiscount,
    canCreateProduct,
  });

  return (
    <PosTerminalClient
      bootstrap={bootstrap}
      currency={user.currency}
      hotelLocale={user.hotelLocale}
    />
  );
}
