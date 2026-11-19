import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, inject, it } from "vitest";

import { createTestSchema } from "../../test/database.ts";
import { connect } from "../db/client.ts";
import { noteStore } from "./notes.ts";

const db = connect(inject("templateDatabaseUrl"));
const notes = noteStore(db);

afterAll(async () => {
  await db.$client.end();
});

describe("noteStore", () => {
  it("lists one person's notes, oldest first, and nothing of another's", async () => {
    const ada = randomUUID();
    const ben = randomUUID();
    const first = await notes.add(ada, { title: "First", body: "" });
    const second = await notes.add(ada, { title: "Second", body: "text" });
    await notes.add(ben, { title: "Ben's", body: "" });
    expect(await notes.forSubject(ada)).toEqual([first, second]);
  });

  it("adds under a fresh id that carries nothing of the person, as a draft", async () => {
    const subject = randomUUID();
    const added = await notes.add(subject, { title: "Idea", body: "Body" });
    expect(added).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      subject,
      title: "Idea",
      body: "Body",
      published: false,
    });
    expect(added.id).not.toContain(subject);
  });

  it("reports when the database skips an insert and returns no note", async () => {
    const schema = await createTestSchema(inject("templateDatabaseUrl"));
    const isolated = connect(schema.url);
    try {
      await isolated.$client.query(
        "CREATE FUNCTION skip_note() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END'",
      );
      await isolated.$client.query(
        "CREATE TRIGGER skip_note BEFORE INSERT ON notes FOR EACH ROW EXECUTE FUNCTION skip_note()",
      );
      await expect(
        noteStore(isolated).add(randomUUID(), { title: "A note", body: "" }),
      ).rejects.toThrow("The note insert returned no row.");
    } finally {
      await isolated.$client.end();
      await schema.drop();
    }
  });

  it("finds a note only for its owner, and nothing for an unknown or malformed id", async () => {
    const owner = randomUUID();
    const note = await notes.add(owner, { title: "Mine", body: "" });
    expect(await notes.find(owner, note.id)).toEqual(note);
    expect(await notes.find(randomUUID(), note.id)).toBeUndefined();
    expect(await notes.find(owner, randomUUID())).toBeUndefined();
    expect(await notes.find(owner, "../not-a-uuid'")).toBeUndefined();
  });

  it("updates only the owner's note, and only the fields it names", async () => {
    const owner = randomUUID();
    const note = await notes.add(owner, { title: "Draft", body: "Keep" });
    expect(await notes.update(randomUUID(), note.id, { title: "Taken" })).toBeUndefined();
    expect(await notes.update(owner, note.id, { title: "Renamed" })).toEqual({
      ...note,
      title: "Renamed",
    });
    expect(await notes.find(owner, note.id)).toEqual({ ...note, title: "Renamed" });
  });

  it("publishes exactly the owner's note it names", async () => {
    const owner = randomUUID();
    const one = await notes.add(owner, { title: "One", body: "" });
    const two = await notes.add(owner, { title: "Two", body: "" });
    expect(await notes.publish(randomUUID(), one.id)).toBeUndefined();
    expect(await notes.publish(owner, one.id)).toEqual({ ...one, published: true });
    expect(await notes.find(owner, two.id)).toEqual(two);
  });

  it("removes exactly the owner's note it names", async () => {
    const owner = randomUUID();
    const one = await notes.add(owner, { title: "One", body: "" });
    const two = await notes.add(owner, { title: "Two", body: "" });
    expect(await notes.remove(randomUUID(), one.id)).toBe(false);
    expect(await notes.remove(owner, one.id)).toBe(true);
    expect(await notes.remove(owner, one.id)).toBe(false);
    expect(await notes.forSubject(owner)).toEqual([two]);
  });

  it("writes nothing when it lists", async () => {
    const subject = randomUUID();
    expect(await notes.forSubject(subject)).toEqual([]);
    expect(await notes.forSubject(subject)).toEqual([]);
    const { rows } = await db.$client.query(
      "select count(*)::int as n from notes where subject = $1",
      [subject],
    );
    expect(rows[0]).toEqual({ n: 0 });
  });
});
