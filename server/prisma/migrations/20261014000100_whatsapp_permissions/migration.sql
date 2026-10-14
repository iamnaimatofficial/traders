-- Gives the Administrator role the two WhatsApp permissions.
--
-- Permissions are rows in RolePermission, and a role holds only what it has a row
-- for — there is no "administrator can do everything" shortcut in the checks. A
-- database created before these keys existed would therefore have an
-- Administrator who cannot open the WhatsApp page. A fresh database is seeded with
-- the full catalogue and gets the same rows from the application; ON CONFLICT
-- makes this safe either way.
--
-- Staff and Order Booker are deliberately left out. Sending as the shop is a
-- decision for an administrator, made in the role editor.

INSERT INTO "RolePermission" ("roleId", "permission")
SELECT r."id", p."permission"
FROM "Role" r
CROSS JOIN (VALUES ('whatsapp.manage'), ('whatsapp.send')) AS p("permission")
WHERE r."slug" = 'administrator'
ON CONFLICT ("roleId", "permission") DO NOTHING;
