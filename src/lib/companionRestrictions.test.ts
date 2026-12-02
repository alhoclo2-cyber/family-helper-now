import { test } from "node:test";
import assert from "node:assert/strict";
import { changeRestriction, emptyRestriction, isCompanionVisible, setCompanionDemoLink, type CompanionRestriction } from "./companionRestrictions";
import { COMPANIONS, store } from "./store";

const RESTRICTIONS_KEY = "solelia-mandataire-restrictions";

function withLocalStorage(run: () => void) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "window", { configurable: true, value: { dispatchEvent: () => true } });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  try { run(); } finally {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
}

function writeStatuses(entries: Record<string, CompanionRestriction>) {
  localStorage.setItem(RESTRICTIONS_KEY, JSON.stringify(entries));
}

test("isCompanionVisible masque les trois restrictions et réapparaît après réactivation", () => {
  withLocalStorage(() => {
    assert.equal(isCompanionVisible("sans-entree"), true);
    for (const status of ["suspended", "closure_pending", "closed"] as const) {
      writeStatuses({ c1: { ...emptyRestriction(), status } });
      assert.equal(isCompanionVisible("c1"), false, status);
    }

    writeStatuses({});
    changeRestriction("c1", "suspension", "agent", "motif assez long");
    assert.equal(isCompanionVisible("c1"), false);
    changeRestriction("c1", "reactivation", "agent");
    assert.equal(isCompanionVisible("c1"), true);

    changeRestriction("c1", "suspension", "agent", "motif assez long");
    changeRestriction("c1", "closure_requested", "agent", "motif assez long");
    assert.equal(isCompanionVisible("c1"), false);
    changeRestriction("c1", "closure_cancelled", "agent");
    assert.equal(isCompanionVisible("c1"), true, "l'annulation de clôture réactive la visibilité");
  });
});

test("un lien de démonstration unique propage le statut et acceptRequest refuse un compagnon masqué", () => {
  withLocalStorage(() => {
    setCompanionDemoLink("compte-a", "c1");
    setCompanionDemoLink("compte-b", "c1");
    const links = JSON.parse(localStorage.getItem("solelia-mandataire-demo-links") ?? "{}") as Record<string, string>;
    assert.deepEqual(links, { "compte-b": "c1" });

    changeRestriction("compte-b", "suspension", "agent", "motif assez long");
    assert.equal(isCompanionVisible("c1"), false);
    const first = store.createRequest({ id: "restriction-explicit", need: "Pharmacie", address: "Paris", phone: "", scheduledAt: Date.now() + 86_400_000 });
    const second = store.createRequest({ id: "restriction-by-id", need: "Pharmacie", address: "Paris", phone: "", scheduledAt: Date.now() + 86_400_000 });
    assert.equal(store.acceptRequest(first, 0, COMPANIONS[0]), false);
    assert.equal(store.acceptRequestBy(second, "c1"), false);
    assert.equal(store.getState().requests.find(r => r.id === first)?.status, "searching");
    assert.equal(store.getState().requests.find(r => r.id === second)?.status, "searching");
    const automatic = store.createRequest({ id: "restriction-automatic", need: "Pharmacie", address: "Paris", phone: "", scheduledAt: Date.now() + 86_400_000 });
    assert.equal(store.acceptRequest(automatic), true);
    assert.equal(store.getState().requests.find(r => r.id === automatic)?.student?.id, "c2");

    changeRestriction("compte-b", "reactivation", "agent");
    assert.equal(isCompanionVisible("c1"), true);
    assert.equal(store.acceptRequestBy(second, "c1"), true);
  });
});
