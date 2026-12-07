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
  },
};

export const DEFAULT_SUPPLIER = 'octopus';

/** The supplier for an id, Octopus for anything unknown (a remembered sign-in from before EDF). */
export const supplierOf = (id) => SUPPLIERS[id] || SUPPLIERS[DEFAULT_SUPPLIER];
