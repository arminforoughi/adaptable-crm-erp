/* A hand-written answer in the format Nexus is asked for. Used by the tests only, never by the app. */
export const shape = (): any => ({
  name: 'Two Tails Grooming', kind: 'Mobile dog grooming', look: { accent: '#0F766E', menu: 'rail', menuColour: 'brand', font: 'Nunito Sans', corners: 'round', spacing: 'regular' }, currency: 'USD', dates: 'en-US', dealView: 'board', schedule: 'day',
  words: { deal: { one: 'Groom', many: 'Grooms' }, contact: { one: 'Dog parent', many: 'Dog parents' }, order: { one: 'Visit', many: 'Visits' }, item: { one: 'Product', many: 'Van stock' }, invoice: { one: 'Bill', many: 'Bills' }, event: { one: 'Booking', many: 'Van diary' } },
  menuOrder: ['home', 'schedule', 'deals', 'contacts', 'orders', 'stock', 'invoices'], roles: [{ id: '', name: 'Owner', hide: [] }, { id: '', name: 'Groomer', hide: ['invoices'] }], resources: ['Van 1', 'Van 2'],
  stages: [{ id: '', name: 'Asked' }, { id: '', name: 'Quoted' }, { id: '', name: 'Booked' }],
  fields: [{ id: '', label: 'Breed', type: 'text', onCards: true, options: [] }, { id: '', label: 'Coat', type: 'select', onCards: true, options: ['Short', 'Curly', 'Double'] }, { id: '', label: 'Bites', type: 'check', onCards: false, options: [] }],
  home: [{ block: 'today', size: 'full' }, { block: 'next', size: 'half' }, { block: 'low', size: 'half' }, { block: 'kpi', size: 'full' }],
});
export const spec = (): any => ({ ...shape(), records: {
  people: ['Jo Reed', 'Sam Ortiz'],
  contacts: ['Lee Park', 'Ana Cruz', 'Max Webb'].map((name, i) => ({ name, company: '', city: 'Austin', phone: '(512) 555-010' + i, group: 'Regular' })),
  items: [{ name: 'Oat shampoo', inStock: 4, minimum: 10, price: 12, supplier: 'PetPro', arriving: 12 }, { name: 'Towels', inStock: 60, minimum: 20, price: 3, supplier: 'PetPro', arriving: 0 }],
  deals: ['Biscuit, full groom', 'Nala, de-shed', 'Otto, first visit'].map((title, i) => ({ title, contact: i, value: 85 + i * 20, stage: i, owner: i % 2, followUpInDays: i, details: [{ label: 'Breed', value: 'Poodle' }, { label: 'Coat', value: 'curly' }, { label: 'Bites', value: 'yes' }], items: [{ item: 1, quantity: 2 }], note: 'Called back' })),
  orders: [{ title: 'Biscuit, nails', contact: 0, total: 30, status: 'Open', daysAgo: 0, items: [{ item: 1, quantity: 1 }] }, { title: 'Nala, bath', contact: 1, total: 60, status: 'Fulfilled', daysAgo: 2, items: [] }],
  invoices: [{ title: 'Nala, bath', contact: 1, total: 60, dueInDays: -3, paid: false }, { title: 'Otto, trim', contact: 2, total: 45, dueInDays: 5, paid: true }],
  events: [{ title: 'Biscuit', resource: 0, contact: 0, inDays: 0, startHour: 9, hours: 1.5 }, { title: 'Nala', resource: 1, contact: 1, inDays: 0, startHour: 11, hours: 1 }],
} });
