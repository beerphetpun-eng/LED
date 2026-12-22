import { randomUUID } from "node:crypto";
import { TagError } from "../domain/tags.mjs";

export function createTagRepository(pool, { schema = "land_radar" } = {}) {
  if (!/^[a-z][a-z0-9_]*$/.test(schema)) throw Error("Invalid tag schema");
  const prefix = `"${schema}".`;
  return {
    async init() {
      await pool.query(`CREATE TABLE IF NOT EXISTS ${prefix}tags(
        id uuid PRIMARY KEY,name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 80),name_key text NOT NULL UNIQUE);
        CREATE TABLE IF NOT EXISTS ${prefix}property_tags(
        property_id text PRIMARY KEY REFERENCES ${prefix}properties(id) ON DELETE CASCADE,
        tag_id uuid NOT NULL REFERENCES ${prefix}tags(id) ON DELETE CASCADE);
        CREATE INDEX IF NOT EXISTS property_tags_tag_idx ON ${prefix}property_tags(tag_id);`);
    },
    async list() {
      return (
        await pool.query(`SELECT t.id,t.name,count(p.property_id)::int AS count FROM ${prefix}tags t
        LEFT JOIN ${prefix}property_tags p ON p.tag_id=t.id GROUP BY t.id ORDER BY t.name_key,t.id`)
      ).rows;
    },
    async create({ name, key }) {
      try {
        return (
          await pool.query(
            `INSERT INTO ${prefix}tags(id,name,name_key) VALUES($1,$2,$3) RETURNING id,name,0 AS count`,
            [randomUUID(), name, key],
          )
        ).rows[0];
      } catch (error) {
        if (error.code === "23505")
          throw new TagError("duplicate", "มีแท็กชื่อนี้แล้ว");
        throw error;
      }
    },
    async remove(id) {
      const result = await pool.query(
        `DELETE FROM ${prefix}tags WHERE id=$1 RETURNING id`,
        [id],
      );
      if (!result.rowCount)
        throw new TagError("not_found", "ไม่พบแท็ก อาจถูกลบแล้ว");
      return { id };
    },
    async assign(propertyId, id) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        if (
          !(
            await client.query(
              `SELECT id FROM ${prefix}properties WHERE id=$1 FOR KEY SHARE`,
              [propertyId],
            )
          ).rowCount
        )
          throw new TagError("not_found", "ไม่พบทรัพย์ อาจหมดอายุและถูกลบแล้ว");
        let tag = null;
        if (id === null)
          await client.query(
            `DELETE FROM ${prefix}property_tags WHERE property_id=$1`,
            [propertyId],
          );
        else {
          tag = (
            await client.query(
              `SELECT id,name FROM ${prefix}tags WHERE id=$1 FOR KEY SHARE`,
              [id],
            )
          ).rows[0];
          if (!tag) throw new TagError("not_found", "ไม่พบแท็ก อาจถูกลบแล้ว");
          await client.query(
            `INSERT INTO ${prefix}property_tags(property_id,tag_id) VALUES($1,$2)
            ON CONFLICT(property_id) DO UPDATE SET tag_id=EXCLUDED.tag_id`,
            [propertyId, id],
          );
        }
        await client.query("COMMIT");
        return { tag };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
