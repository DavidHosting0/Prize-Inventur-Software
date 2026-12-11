"use client";

import { useParams } from "next/navigation";
import { InventoryLiveView } from "@/views/inventory-live-view";

export default function InventoryLivePage() {
  const params = useParams<{ id: string }>();
  return <InventoryLiveView countId={params.id} />;
}
