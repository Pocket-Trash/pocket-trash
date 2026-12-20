-- Read-only. Lists collection items that point at a product their owner
-- cannot see: a private or unapproved product that someone else owns.
-- kind_count is the number of rows of that kind.
--
-- Catalog staff can see every product, and roles are not stored in the
-- database, so items owned by staff also appear here and are expected.
-- owner_user_id is the internal users.id, so staff rows can be set aside.
-- A row is likely legitimate when item_created_at is earlier than
-- product_privated_at or product_approval_decided_at: the product turned
-- private or lost approval after the owner added it.
with reference (kind, collection_item_id, product_id) as (
  select 'spinner', id, product_spinner_id from collection_detail_spinner
  union all
  select 'spinner_button', id, product_spinner_button_id
  from collection_detail_spinner_button
  union all
  select 'slider', id, product_slider_id from collection_detail_slider
  union all
  select 'slider_plate', id, product_slider_plate_id
  from collection_detail_slider_plate
  union all
  select 'slider_insert', id, product_slider_insert_id
  from collection_detail_slider_insert
  union all
  select 'pen', id, product_pen_id from collection_detail_pen
  union all
  select 'installed_refill', id, installed_refill_product_id
  from collection_detail_pen
  where installed_refill_product_id is not null
  union all
  select 'pen_clip', id, product_pen_clip_id from collection_detail_pen_clip
  union all
  select 'pen_tip', id, product_pen_tip_id from collection_detail_pen_tip
  union all
  select 'pen_top_cap', id, product_pen_top_cap_id
  from collection_detail_pen_top_cap
  union all
  select 'pen_mechanism', id, product_pen_mechanism_id
  from collection_detail_pen_mechanism
  union all
  select 'pen_actuator', id, product_pen_actuator_id
  from collection_detail_pen_actuator
  union all
  select 'fountain_pen', id, product_fountain_pen_id
  from collection_detail_fountain_pen
  union all
  select 'nib', id, product_nib_id from collection_detail_nib
)
select
  reference.kind,
  count(*) over (partition by reference.kind) as kind_count,
  reference.collection_item_id,
  reference.product_id,
  collection_item.owner_id as owner_user_id,
  collection_item.created_at as item_created_at,
  product.approval_status,
  product.is_private,
  product.privated_at as product_privated_at,
  product.approval_decided_at as product_approval_decided_at
from reference
inner join collection_item on collection_item.id = reference.collection_item_id
inner join users on users.id = collection_item.owner_id
inner join product on product.id = reference.product_id
where not (product.approval_status = 'approved' and product.is_private = false)
  and product.owner_clerk_id is distinct from users.clerk_id
order by reference.kind, reference.collection_item_id;
