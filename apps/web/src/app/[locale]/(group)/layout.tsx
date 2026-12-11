import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { ActiveHotelSession } from "@/components/active-hotel-session";

export default async function GroupLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/${locale}/login`);
  }
  if (session.user.accountType !== "GROUP") {
    redirect(`/${locale}/dashboard`);
  }
  // The group pages belong to no hotel, whatever the login last used.
  return <ActiveHotelSession hotel={null}>{children}</ActiveHotelSession>;
}
