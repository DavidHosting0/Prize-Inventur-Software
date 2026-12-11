import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useAuth } from "../auth";
import { ApiRequestError } from "../api";
import { useFocusEffect } from "../useFocusEffect";
import { colors, styles } from "../theme";
import {
  discardFailed,
  enqueueEntry,
  getDeviceZone,
  loadCount,
  loadOpenCounts,
  readQueue,
  setDeviceZone,
  syncQueue,
  toCountUnits,
  type CachedCount,
  type CountArticle,
  type OpenCount,
  type QueuedEntry,
} from "../inventory-offline";

const ERRORS: Record<string, string> = {
  COUNT_NOT_EDITABLE: "Die Inventur ist nicht mehr im Zählmodus.",
  COUNT_NOT_FOUND: "Inventur nicht gefunden.",
  ZONE_NOT_FOUND: "Zone nicht gefunden.",
  PRODUCT_NOT_FOUND: "Artikel nicht gefunden.",
  INVALID_QUANTITY: "Ungültige Menge.",
  Forbidden: "Keine Berechtigung zum Zählen.",
};

const errorText = (code: string) => ERRORS[code] ?? code;

function unitLabel(a: CountArticle) {
  if (a.trackLiquid && a.bottleContentMl) return "Flaschen";
  const map: Record<string, string> = {
    PIECE: "Stück",
    KG: "kg",
    G: "g",
    LITER: "Liter",
    ML: "ml",
    BOTTLE: "Flaschen",
    CARTON: "Karton",
    PACK: "Packung",
  };
  return map[a.unit] ?? a.unit;
}

export function InventoryScreen({ active }: { active: boolean }) {
  const { user } = useAuth();
  const hotelId = user?.hotelId ?? "";

  const [counts, setCounts] = useState<OpenCount[]>([]);
  const [count, setCount] = useState<CachedCount | null>(null);
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueuedEntry[]>([]);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [article, setArticle] = useState<CountArticle | null>(null);
  const [qtyText, setQtyText] = useState("");
  const searchRef = useRef<TextInput>(null);

  const refreshQueue = useCallback(async () => setQueue(await readQueue()), []);

  const sync = useCallback(async () => {
    setSyncing(true);
    try {
      const result = await syncQueue();
      setOffline(result.offline);
    } finally {
      setSyncing(false);
      await refreshQueue();
    }
  }, [refreshQueue]);

  const loadList = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const result = await loadOpenCounts();
      setCounts(result.counts);
      setOffline(result.offline);
    } catch (e) {
      setError(e instanceof ApiRequestError ? errorText(e.message) : "Laden fehlgeschlagen");
    } finally {
      setLoading(false);
    }
    await refreshQueue();
    void sync();
  }, [refreshQueue, sync]);

  useFocusEffect(loadList, active);

  useEffect(() => {
    if (!hotelId) return;
    getDeviceZone(hotelId).then(setZoneId);
  }, [hotelId]);

  // Send waiting counts every 30 seconds while the screen is open.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      void sync();
    }, 30_000);
    return () => clearInterval(timer);
  }, [active, sync]);

  async function openCount(id: string) {
    setError(null);
    setLoading(true);
    try {
      const result = await loadCount(id);
      setOffline(result.offline);
      if (!result.count) {
        setError("Diese Inventur ist auf dem Gerät nicht gespeichert. Bitte einmal mit Verbindung öffnen.");
        return;
      }
      setCount(result.count);
      if (zoneId && !result.count.zones.some((z) => z.id === zoneId)) {
        setZoneId(null);
      }
      setQ("");
      setArticle(null);
    } catch (e) {
      setError(e instanceof ApiRequestError ? errorText(e.message) : "Laden fehlgeschlagen");
    } finally {
      setLoading(false);
    }
  }

  async function chooseZone(id: string | null) {
    setZoneId(id);
    setArticle(null);
    if (hotelId) await setDeviceZone(hotelId, id);
  }

  /** What I counted of an article in this zone: the newest local entry, else the server's. */
  const countedHere = useCallback(
    (a: CountArticle): number | null => {
      if (!count) return null;
      const local = queue
        .filter(
          (e) =>
            e.countId === count.id &&
            e.productId === a.productId &&
            (e.zoneId ?? null) === zoneId &&
            !e.error
        )
        .sort((x, y) => y.countedAt.localeCompare(x.countedAt))[0];
      if (local) return local.quantity;
      const server = count.entries.find(
        (e) =>
          e.itemId === a.itemId &&
          e.round === a.round &&
          (e.zoneId ?? null) === zoneId &&
          e.userId === user?.id
      );
      return server ? toCountUnits(a, server.quantity) : null;
    },
    [count, queue, zoneId, user?.id]
  );

  const filtered = useMemo(() => {
    if (!count) return [];
    const needle = q.trim().toLowerCase();
    const list = needle
      ? count.articles.filter(
          (a) =>
            a.name.toLowerCase().includes(needle) ||
            a.sku.toLowerCase().includes(needle) ||
            a.ean === q.trim() ||
            a.barcode === q.trim()
        )
      : count.articles;
    // Lines to recount first.
    return [...list].sort(
      (a, b) => Number(b.recountRequired) - Number(a.recountRequired) || a.name.localeCompare(b.name, "de")
    );
  }, [count, q]);

  function selectArticle(a: CountArticle) {
    setArticle(a);
    const here = countedHere(a);
    setQtyText(here == null ? "" : String(here));
  }

  /** Scanner or Enter: an exact code opens the article directly. */
  function onSubmitSearch() {
    if (!count) return;
    const code = q.trim();
    if (!code) return;
    const exact = count.articles.find(
      (a) =>
        a.ean === code ||
        a.barcode === code ||
        (a.codes ?? []).includes(code) ||
        a.sku.toLowerCase() === code.toLowerCase()
    );
    if (exact) {
      selectArticle(exact);
      setQ("");
    } else if (filtered.length === 1) {
      selectArticle(filtered[0]!);
      setQ("");
    }
  }

  async function save() {
    if (!count || !article) return;
    const qty = Number(qtyText.replace(",", "."));
    if (!Number.isFinite(qty) || qty < 0) {
      setError(errorText("INVALID_QUANTITY"));
      return;
    }
    setError(null);
    await enqueueEntry({
      countId: count.id,
      productId: article.productId,
      zoneId,
      quantity: qty,
    });
    setArticle(null);
    setQtyText("");
    await refreshQueue();
    searchRef.current?.focus();
    void sync();
  }

  function step(delta: number) {
    const current = Number(qtyText.replace(",", ".")) || 0;
    setQtyText(String(Math.max(0, Number((current + delta).toFixed(3)))));
  }

  const pending = queue.filter((e) => !e.error && (!count || e.countId === count.id)).length;
  const failed = queue.filter((e) => e.error && (!count || e.countId === count.id));

  const statusBar = (
    <View style={[styles.card, { flexDirection: "row", alignItems: "center", gap: 10 }]}>
      <View
        style={{
          width: 10,
          height: 10,
          borderRadius: 5,
          backgroundColor: offline ? colors.danger : pending > 0 ? "#c98a00" : colors.success,
        }}
      />
      <Text style={{ flex: 1, color: colors.ink, fontSize: 13 }}>
        {offline
          ? `Offline – ${pending} Zählungen warten und werden gesendet, sobald wieder Verbindung besteht.`
          : pending > 0
            ? `${pending} Zählungen werden gesendet …`
            : "Alles gesendet."}
      </Text>
      <Pressable onPress={() => void sync()} disabled={syncing}>
        <Text style={{ color: colors.accent, fontWeight: "700" }}>
          {syncing ? "…" : "Senden"}
        </Text>
      </Pressable>
    </View>
  );

  const failedBox =
    failed.length > 0 ? (
      <View style={[styles.card, { borderColor: colors.danger }]}>
        <Text style={{ color: colors.danger, fontWeight: "700" }}>
          {failed.length} Zählungen wurden abgelehnt
        </Text>
        <Text style={styles.cardMeta}>{errorText(failed[0]!.error ?? "")}</Text>
        <Pressable
          style={styles.secondaryButton}
          onPress={async () => {
            await discardFailed(count?.id);
            await refreshQueue();
          }}
        >
          <Text style={styles.secondaryButtonText}>Abgelehnte verwerfen</Text>
        </Pressable>
      </View>
    ) : null;

  // ---- List of open counts -------------------------------------------------
  if (!count) {
    return (
      <View style={styles.screen}>
        <FlatList
          data={counts}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{ padding: 16, paddingBottom: 24 }}
          refreshControl={<RefreshControl refreshing={loading} onRefresh={loadList} />}
          ListHeaderComponent={
            <View>
              <Text style={styles.title}>Inventur</Text>
              <Text style={styles.subtitle}>
                Offene Inventur wählen. Gezählt wird auch ohne Verbindung.
              </Text>
              {statusBar}
              {failedBox}
              {error ? <Text style={styles.error}>{error}</Text> : null}
            </View>
          }
          ListEmptyComponent={
            loading ? (
              <ActivityIndicator style={{ marginTop: 24 }} />
            ) : (
              <Text style={styles.empty}>Keine offene Inventur.</Text>
            )
          }
          renderItem={({ item }) => (
            <Pressable style={styles.card} onPress={() => void openCount(item.id)}>
              <Text style={styles.cardTitle}>{item.name}</Text>
              <Text style={styles.cardMeta}>
                {item.progress
                  ? `${item.progress.countedCount} von ${item.progress.itemCount} gezählt`
                  : item.status}
              </Text>
            </Pressable>
          )}
        />
      </View>
    );
  }

  // ---- Counting ------------------------------------------------------------
  return (
    <View style={styles.screen}>
      <View style={[styles.padded, { paddingBottom: 0 }]}>
        <View style={styles.row}>
          <Pressable
            onPress={() => {
              setCount(null);
              setArticle(null);
              void loadList();
            }}
          >
            <Text style={{ color: colors.accent, fontWeight: "700" }}>‹ Zurück</Text>
          </Pressable>
          <Text style={[styles.cardMeta, { marginTop: 0 }]}>
            {offline ? "Offline-Kopie" : "Online"}
          </Text>
        </View>
        <Text style={[styles.title, { marginTop: 8 }]} numberOfLines={1}>
          {count.name}
        </Text>

        {count.zones.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
            {[{ id: null as string | null, name: "Ganzes Lager" }, ...count.zones].map((z) => {
              const on = (z.id ?? null) === zoneId;
              return (
                <Pressable
                  key={z.id ?? "none"}
                  onPress={() => void chooseZone(z.id)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: on ? colors.accent : colors.line,
                    backgroundColor: on ? colors.accentSoft : colors.card,
                    marginRight: 8,
                  }}
                >
                  <Text style={{ color: on ? colors.accent : colors.ink, fontWeight: "600" }}>
                    {z.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {statusBar}
        {failedBox}
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {article ? (
          <View style={[styles.card, { borderColor: colors.accent }]}>
            <Text style={styles.cardTitle}>{article.name}</Text>
            <Text style={styles.cardMeta}>
              {article.sku} · in {unitLabel(article)}
              {article.recountRequired ? " · bitte nachzählen" : ""}
            </Text>
            <View style={[styles.row, { marginTop: 12 }]}>
              <Pressable style={[styles.secondaryButton, { flex: 1, marginTop: 0 }]} onPress={() => step(-1)}>
                <Text style={styles.secondaryButtonText}>−1</Text>
              </Pressable>
              <TextInput
                style={[styles.input, { flex: 2, marginBottom: 0, textAlign: "center", fontSize: 22 }]}
                keyboardType="decimal-pad"
                value={qtyText}
                onChangeText={setQtyText}
                placeholder="0"
                placeholderTextColor={colors.muted}
                autoFocus
                selectTextOnFocus
                onSubmitEditing={() => void save()}
              />
              <Pressable style={[styles.secondaryButton, { flex: 1, marginTop: 0 }]} onPress={() => step(1)}>
                <Text style={styles.secondaryButtonText}>+1</Text>
              </Pressable>
            </View>
            {article.trackLiquid ? (
              <View style={[styles.row, { marginTop: 8 }]}>
                {[0.25, 0.5, 0.75].map((f) => (
                  <Pressable
                    key={f}
                    style={[styles.secondaryButton, { flex: 1, marginTop: 0 }]}
                    onPress={() => step(f)}
                  >
                    <Text style={styles.secondaryButtonText}>+{f}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <Pressable style={[styles.button, { marginTop: 12 }]} onPress={() => void save()}>
              <Text style={styles.buttonText}>Speichern</Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={() => setArticle(null)}>
              <Text style={styles.secondaryButtonText}>Abbrechen</Text>
            </Pressable>
          </View>
        ) : (
          <TextInput
            ref={searchRef}
            style={styles.input}
            placeholder="Scannen oder Artikel suchen …"
            placeholderTextColor={colors.muted}
            value={q}
            onChangeText={setQ}
            onSubmitEditing={onSubmitSearch}
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            blurOnSubmit={false}
          />
        )}
      </View>

      {article ? null : (
        <FlatList
          data={filtered}
          keyExtractor={(a) => a.productId}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
          ListEmptyComponent={<Text style={styles.empty}>Kein Artikel gefunden.</Text>}
          renderItem={({ item }) => {
            const here = countedHere(item);
            return (
              <Pressable style={styles.card} onPress={() => selectArticle(item)}>
                <View style={styles.row}>
                  <Text style={[styles.cardTitle, { flex: 1 }]} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={{ fontWeight: "700", color: here == null ? colors.muted : colors.success }}>
                    {here == null ? "–" : `${here} ${unitLabel(item)}`}
                  </Text>
                </View>
                <Text style={styles.cardMeta}>
                  {item.sku}
                  {item.recountRequired ? " · NACHZÄHLEN" : ""}
                </Text>
              </Pressable>
            );
          }}
        />
      )}
    </View>
  );
}
