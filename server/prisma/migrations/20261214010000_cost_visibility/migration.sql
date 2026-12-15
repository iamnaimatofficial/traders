-- Who sees what goods cost and what is made on them: everyone who could before,
-- except order bookers. An Administrator always can.
INSERT INTO "RolePermission" ("roleId", "permission")
SELECT r."id", 'costs.view' FROM "Role" r
WHERE r."slug" = 'administrator'
   OR (
     r."slug" <> 'order-booker'
     AND NOT EXISTS (
       SELECT 1 FROM "RolePermission" p WHERE p."roleId" = r."id" AND p."permission" = 'orders.book'
     )
   )
ON CONFLICT DO NOTHING;
