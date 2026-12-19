export const SQL = `
CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  contact text,
  email text,
  plan text CHECK (plan IN ('starter', 'business', 'enterprise')),
  country text
);

CREATE TABLE tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject text NOT NULL,
  status text NOT NULL CHECK (status IN ('new', 'open', 'pending', 'solved', 'closed')),
  priority text CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  channel text CHECK (channel IN ('email', 'chat', 'phone', 'web')),
  customer uuid REFERENCES customers (id) ON DELETE SET NULL,
  assignee text,
  created_at date,
  resolved_at date,
  satisfaction integer CHECK (satisfaction BETWEEN 1 AND 5)
);

INSERT INTO customers (id, name, contact, email, plan, country) VALUES
  ('40000000-0000-4000-8000-000000000001', 'Acme Corp', 'Ava Patel', 'ava.patel@acme.example', 'enterprise', 'US'),
  ('40000000-0000-4000-8000-000000000002', 'Globex', 'Maya Rossi', 'maya.rossi@globex.example', 'business', 'US'),
  ('40000000-0000-4000-8000-000000000003', 'Initech', 'Leo Okafor', 'leo.okafor@initech.example', 'starter', 'US'),
  ('40000000-0000-4000-8000-000000000004', 'Brightline Health', 'Grace Liu', 'grace.liu@brightline.example', 'enterprise', 'US'),
  ('40000000-0000-4000-8000-000000000005', 'Harbor Foods', 'Sofia Martins', 'sofia.martins@harborfoods.example', 'business', 'US'),
  ('40000000-0000-4000-8000-000000000006', 'Fernwood Analytics', 'Priya Nair', 'priya.nair@fernwood.example', 'business', 'GB'),
  ('40000000-0000-4000-8000-000000000007', 'Copperleaf Imports', 'Lucas Moreau', 'lucas.moreau@copperleaf.example', 'starter', 'CA'),
  ('40000000-0000-4000-8000-000000000008', 'Lumen Video', 'Emma Tremblay', 'emma.tremblay@lumen.example', 'business', 'FR'),
  ('40000000-0000-4000-8000-000000000009', 'Maple Street Capital', 'Hana Sato', 'hana.sato@maplestreet.example', 'enterprise', 'CA'),
  ('40000000-0000-4000-8000-000000000010', 'Keystone Identity', 'Jonas Weber', 'jonas.weber@keystone.example', 'starter', 'US'),
  ('40000000-0000-4000-8000-000000000011', 'Bluefin Insurance', 'Isla Byrne', 'isla.byrne@bluefin.example', 'business', 'NL'),
  ('40000000-0000-4000-8000-000000000012', 'Cirrus Cloud', 'Diego Silva', 'diego.silva@cirrus.example', 'starter', 'JP');

INSERT INTO tickets (id, subject, status, priority, channel, customer, assignee, created_at, resolved_at, satisfaction) VALUES
  ('50000000-0000-4000-8000-000000000001', 'Can''t sign in after password reset', 'solved', 'normal', 'chat', '40000000-0000-4000-8000-000000000010', 'Casey Ortiz', current_date - 5, current_date - 1, 4),
  ('50000000-0000-4000-8000-000000000002', 'Export to CSV times out', 'new', 'normal', 'phone', '40000000-0000-4000-8000-000000000002', NULL, current_date - 33, NULL, NULL),
  ('50000000-0000-4000-8000-000000000003', 'Invoice shows the wrong VAT number', 'closed', 'low', 'email', '40000000-0000-4000-8000-000000000009', 'Morgan Shaw', current_date - 41, current_date - 37, 1),
  ('50000000-0000-4000-8000-000000000004', 'How do I add a teammate?', 'pending', 'high', 'web', '40000000-0000-4000-8000-000000000001', 'Riley Park', current_date - 58, NULL, NULL),
  ('50000000-0000-4000-8000-000000000005', 'Webhook deliveries failing with 500', 'solved', 'urgent', 'chat', '40000000-0000-4000-8000-000000000011', 'Casey Ortiz', current_date - 12, current_date - 6, 5),
  ('50000000-0000-4000-8000-000000000006', 'Charged twice this month', 'open', 'urgent', 'chat', '40000000-0000-4000-8000-000000000007', 'Riley Park', current_date - 52, NULL, NULL),
  ('50000000-0000-4000-8000-000000000007', 'Dashboard loads slowly', 'open', 'normal', 'web', '40000000-0000-4000-8000-000000000001', 'Riley Park', current_date - 24, NULL, NULL),
  ('50000000-0000-4000-8000-000000000008', 'Request: dark mode', 'closed', 'normal', 'web', '40000000-0000-4000-8000-000000000009', 'Casey Ortiz', current_date - 58, current_date - 54, 4),
  ('50000000-0000-4000-8000-000000000009', 'SSO setup with Okta', 'closed', 'normal', 'chat', '40000000-0000-4000-8000-000000000008', 'Casey Ortiz', current_date - 23, current_date - 23, 4),
  ('50000000-0000-4000-8000-000000000010', 'API rate limit too low', 'pending', 'normal', 'web', '40000000-0000-4000-8000-000000000008', 'Morgan Shaw', current_date - 36, NULL, NULL),
  ('50000000-0000-4000-8000-000000000011', 'Can we change our billing email?', 'open', 'high', 'chat', '40000000-0000-4000-8000-000000000005', 'Riley Park', current_date - 38, NULL, NULL),
  ('50000000-0000-4000-8000-000000000012', 'Data missing after import', 'new', 'low', 'web', '40000000-0000-4000-8000-000000000011', NULL, current_date - 53, NULL, NULL),
  ('50000000-0000-4000-8000-000000000013', 'Mobile app crashes on launch', 'open', 'normal', 'email', '40000000-0000-4000-8000-000000000003', 'Riley Park', current_date - 2, NULL, NULL),
  ('50000000-0000-4000-8000-000000000014', 'Cancel our plan at renewal', 'pending', 'high', 'chat', '40000000-0000-4000-8000-000000000010', 'Riley Park', current_date - 21, NULL, NULL),
  ('50000000-0000-4000-8000-000000000015', 'Two-factor codes not arriving', 'closed', 'normal', 'email', '40000000-0000-4000-8000-000000000007', 'Morgan Shaw', current_date - 60, current_date - 60, 5),
  ('50000000-0000-4000-8000-000000000016', 'Search doesn''t find archived items', 'solved', 'urgent', 'chat', '40000000-0000-4000-8000-000000000005', 'Casey Ortiz', current_date - 79, current_date - 79, 5),
  ('50000000-0000-4000-8000-000000000017', 'Need a copy of our DPA', 'open', 'low', 'chat', '40000000-0000-4000-8000-000000000002', 'Casey Ortiz', current_date - 65, NULL, NULL),
  ('50000000-0000-4000-8000-000000000018', 'Permissions: viewer can edit', 'open', 'normal', 'phone', '40000000-0000-4000-8000-000000000009', 'Morgan Shaw', current_date - 25, NULL, NULL),
  ('50000000-0000-4000-8000-000000000019', 'Time zone wrong on reports', 'solved', 'high', 'web', '40000000-0000-4000-8000-000000000008', 'Casey Ortiz', current_date - 33, current_date - 28, NULL),
  ('50000000-0000-4000-8000-000000000020', 'Bulk delete removed too much', 'closed', 'low', 'phone', '40000000-0000-4000-8000-000000000012', 'Riley Park', current_date - 7, current_date - 7, 5),
  ('50000000-0000-4000-8000-000000000021', 'Upgrade to enterprise', 'solved', 'normal', 'email', '40000000-0000-4000-8000-000000000011', 'Casey Ortiz', current_date - 59, current_date - 57, 4),
  ('50000000-0000-4000-8000-000000000022', 'Calendar sync stopped', 'solved', 'normal', 'phone', '40000000-0000-4000-8000-000000000007', 'Riley Park', current_date - 84, current_date - 84, NULL),
  ('50000000-0000-4000-8000-000000000023', 'Error 403 on shared link', 'pending', 'high', 'phone', '40000000-0000-4000-8000-000000000005', 'Riley Park', current_date - 46, NULL, NULL),
  ('50000000-0000-4000-8000-000000000024', 'Refund for unused seats', 'new', 'low', 'email', '40000000-0000-4000-8000-000000000003', NULL, current_date - 35, NULL, NULL),
  ('50000000-0000-4000-8000-000000000025', 'Attachment upload fails over 10 MB', 'pending', 'high', 'email', '40000000-0000-4000-8000-000000000001', 'Riley Park', current_date - 21, NULL, NULL),
  ('50000000-0000-4000-8000-000000000026', 'Custom domain certificate expired', 'pending', 'high', 'phone', '40000000-0000-4000-8000-000000000004', 'Morgan Shaw', current_date - 75, NULL, NULL),
  ('50000000-0000-4000-8000-000000000027', 'Audit log export', 'solved', 'high', 'web', '40000000-0000-4000-8000-000000000003', 'Riley Park', current_date - 69, current_date - 67, 3),
  ('50000000-0000-4000-8000-000000000028', 'Slack notifications duplicated', 'solved', 'normal', 'chat', '40000000-0000-4000-8000-000000000005', 'Riley Park', current_date - 9, current_date - 6, 4),
  ('50000000-0000-4000-8000-000000000029', 'Can''t remove a former employee', 'open', 'urgent', 'web', '40000000-0000-4000-8000-000000000005', 'Morgan Shaw', current_date - 17, NULL, NULL),
  ('50000000-0000-4000-8000-000000000030', 'Reports show yesterday''s data', 'solved', 'high', 'web', '40000000-0000-4000-8000-000000000003', 'Riley Park', current_date - 7, current_date - 7, NULL),
  ('50000000-0000-4000-8000-000000000031', 'Feature request: recurring tasks', 'solved', 'normal', 'phone', '40000000-0000-4000-8000-000000000009', 'Morgan Shaw', current_date - 49, current_date - 46, 4),
  ('50000000-0000-4000-8000-000000000032', 'Locked out after too many attempts', 'new', 'urgent', 'chat', '40000000-0000-4000-8000-000000000012', NULL, current_date - 31, NULL, NULL),
  ('50000000-0000-4000-8000-000000000033', 'Payment method declined', 'open', 'normal', 'email', '40000000-0000-4000-8000-000000000005', 'Jamie Fox', current_date - 68, NULL, NULL),
  ('50000000-0000-4000-8000-000000000034', 'Trial extension', 'pending', 'low', 'chat', '40000000-0000-4000-8000-000000000002', 'Riley Park', current_date - 51, NULL, NULL),
  ('50000000-0000-4000-8000-000000000035', 'Integration with Salesforce', 'open', 'low', 'phone', '40000000-0000-4000-8000-000000000008', 'Jamie Fox', current_date - 34, NULL, NULL),
  ('50000000-0000-4000-8000-000000000036', 'Wrong currency on invoice', 'solved', 'low', 'phone', '40000000-0000-4000-8000-000000000004', 'Jamie Fox', current_date - 54, current_date - 53, 1),
  ('50000000-0000-4000-8000-000000000037', 'Page shows blank after update', 'open', 'low', 'email', '40000000-0000-4000-8000-000000000002', 'Casey Ortiz', current_date - 39, NULL, NULL),
  ('50000000-0000-4000-8000-000000000038', 'Delete my personal data', 'new', 'high', 'email', '40000000-0000-4000-8000-000000000009', NULL, current_date - 9, NULL, NULL),
  ('50000000-0000-4000-8000-000000000039', 'CSV import maps columns wrong', 'new', 'low', 'web', '40000000-0000-4000-8000-000000000012', NULL, current_date - 58, NULL, NULL),
  ('50000000-0000-4000-8000-000000000040', 'Training session for new team', 'open', 'urgent', 'chat', '40000000-0000-4000-8000-000000000002', 'Casey Ortiz', current_date - 62, NULL, NULL);
`;
