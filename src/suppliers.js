// The suppliers EMT-Lite can sign in to (docs/suppliers-design.md §5.1): each runs Kraken, Octopus's
// platform, on a host of its own. The one place a supplier is described. Adding one means its host
// in public/_headers' connect-src as well: the CSP is what keeps a key from going anywhere else.

export const SUPPLIERS = {
  octopus: {
    id: 'octopus',
    name: 'Octopus',
    api: 'https://api.oegb-kraken.energy',
    keyPage: 'https://octopus.energy/dashboard/new/accounts/personal-details/api-access',
    keyPageLabel: 'Personal details → API access',
    // email and password are deprecated on Kraken (design §2.3): offered only where a key is hard to get
    password: false,
    passwordFirst: false,
    credits: true,                 // its credits on the bill card (src/credits.js)
    octopoints: true,              // and the Octopoints held
    // Octopus's own app API, undocumented: the Octoplus events joined, and nothing else (design §5.6)
    eventsApi: 'https://api.backend.octopus.energy',
  },
  edf: {
    id: 'edf',
    name: 'EDF',
    api: 'https://api.edfgb-kraken.energy',
    keyPage: null,                 // where EDF shows the key is to be confirmed by an EDF customer (§2.4)
    keyPageLabel: null,
    password: true,                // EDF regenerates its key, and a program cannot read it back
    // EDF shows its customers no key that we know of (an EDF integration mints one): the form opens
    // on email and password, with the key a click away (the user, 7 Dec 2026; design §3.1)
    passwordFirst: true,
    // read as Octopus's are: EMT saw an EDF account's, and they matched its statement (design §5.6)
    credits: true,
    octopoints: false,
    eventsApi: null,
  },
};

export const DEFAULT_SUPPLIER = 'octopus';

/** The supplier for an id, Octopus for anything unknown (a remembered sign-in from before EDF). */
export const supplierOf = (id) => SUPPLIERS[id] || SUPPLIERS[DEFAULT_SUPPLIER];

/** The remembered sign-ins, [{ supplier, account, rt, rtExp }], from what Remember me stored
 *  (src/main.js, docs/suppliers-design.md §5.7). One stored before EDF (a single `rt`, no supplier)
 *  is read as Octopus's. Pure. */
export function rememberedSignIns(r) {
  if (Array.isArray(r?.signIns)) return r.signIns.filter((x) => x?.rt);
  return r?.rt ? [{ supplier: supplierOf(r.supplier).id, account: r.account ?? null, rt: r.rt, rtExp: r.rtExp ?? null }] : [];
}
