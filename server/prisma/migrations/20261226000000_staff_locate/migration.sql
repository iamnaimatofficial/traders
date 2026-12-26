-- Seeing where staff are is private: only an Administrator starts with it.
INSERT INTO "RolePermission" ("roleId", "permission")
SELECT r."id", 'staff.locate' FROM "Role" r
WHERE r."slug" = 'administrator'
ON CONFLICT DO NOTHING;
