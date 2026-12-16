-- SIGER4 - Rol de Coordinación Regional para "Alertas Regionales" (v1.21.0)
--
-- Contexto: el módulo "Alertas Regionales" (0124 a 0129) coordina pedidos de colaboración entre cuarteles. Lo opera la
-- Coordinación Regional. SIGER4 no tenía ese rol: lo más parecido, Secretario Regional y Director de Escuela, son
-- autoridades administrativas y de Escuela, no de movilización. No se reutiliza ninguno de los dos, para no dar sin querer
-- esa autoridad a quien ya los tiene.
--
-- Rol nuevo:
--   - coordinador_regional (Coordinador Regional): opera las convocatorias de su Regional. Su división es la Regional,
--     igual que Secretario Regional y Director de Escuela. Solo lo asigna Informática (user_roles es de escritura de
--     Informática y admin-create-user / admin-update-user lo piden también).
--
-- Postgres no permite usar un valor nuevo de un enum en la misma transacción en la que se agrega: esta migración va sola y
-- antes de 0124 (mismo motivo que 0094, 0105 y 0121).
--
-- Es idempotente: se puede volver a correr. No modifica datos.

alter type role_key add value if not exists 'coordinador_regional';
