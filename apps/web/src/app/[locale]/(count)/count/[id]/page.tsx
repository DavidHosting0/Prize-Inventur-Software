import { setRequestLocale } from "next-intl/server";
import { CountMobileView } from "@/views/count-mobile-view";

export default async function CountPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  return <CountMobileView countId={id} />;
}
