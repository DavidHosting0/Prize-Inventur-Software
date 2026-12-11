import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { AppFrame } from "@/components/app-shell";

export default async function AppLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // The session callback blanks the id of deleted or deactivated users.
  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/${locale}/login`);
  }
  return <AppFrame>{children}</AppFrame>;
}
