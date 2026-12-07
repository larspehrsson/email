import type { Catalog } from '../lib/i18n';

/** The UI's text in US English, the language the others are translated from (#92). Grouped by
 *  the part of the window it's in; see `lib/i18n.ts` for holes and counts. */
export const en = {
  common: {
    close: 'Close',
  },
  tags: {
    dotsLabel: 'Tags: {names}',
    notDefinedHere: '{keyword} (not defined here)',
    search: 'Search tag {name}',
    mailTagged: 'Mail tagged {name}, in every account',
    remove: 'Remove tag',
    removeNamed: 'Remove tag {name}',
    menu: {
      label: 'Tags',
      removeAll: 'Remove all tags',
      manage: 'Manage tags…',
    },
    manage: {
      label: 'Manage tags',
      title: 'Tags',
      color: 'Color {color}',
      customColor: 'Custom color',
      changeColor: 'Change color',
      name: 'Tag name',
      keyword: 'IMAP keyword',
      fromAnotherApp: 'from another app',
      define: 'Define',
      delete: 'Delete tag',
      deleteNamed: 'Delete tag {name}',
      deleteConfirm: 'Delete tag "{name}"? Messages keep the tag on the server; it will show as ‘{keyword}’ until defined again.',
      newColor: 'Color for the new tag',
      newName: 'New tag',
      add: 'Add',
    },
  },
} as const satisfies Catalog;
