-- The payroll permissions, for Administrators that already exist.
--
-- Roles are data and Administrator has no automatic bypass, so a permission added
-- to the catalogue reaches an existing Administrator only if it is written here.
-- Nothing else is granted: payroll is pay and deductions for everyone on the staff,
-- and a role gets it only when an administrator chooses to give it.

INSERT INTO "RolePermission" ("roleId", "permission")
SELECT r."id", p."permission"
FROM "Role" r
CROSS JOIN (VALUES ('payroll.view'), ('payroll.manage')) AS p("permission")
WHERE r."slug" = 'administrator'
ON CONFLICT DO NOTHING;
