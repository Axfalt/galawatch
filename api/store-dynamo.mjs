// The Store (see store.mjs) on one DynamoDB table: pk/sk strings, TTL attribute `ttl` (epoch seconds).
//   user#<id>        profile      name, avatar, settings, live (town snapshot), liveAt
//   user#<id>        town#<key>   file (TownFile JSON), rev, name, day, updatedAt
//   session#<token>  s            userId, ttl
//   catalog          <name>       data, ttl
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { Conflict } from './store.mjs';

/** @returns {import('./store.mjs').Store} */
export function createDynamoStore(table, now = () => Date.now()) {
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
  const get = async (pk, sk) => (await db.send(new GetCommand({ TableName: table, Key: { pk, sk } }))).Item ?? null;
  const alive = (x) => x && (!x.ttl || x.ttl * 1000 > now());
  return {
    async getSession(token) {
      const s = await get(`session#${token}`, 's');
      return alive(s) ? { userId: s.userId } : null;
    },
    async putSession(token, userId, expires) {
      await db.send(new PutCommand({ TableName: table, Item: { pk: `session#${token}`, sk: 's', userId, ttl: expires } }));
    },
    async deleteSession(token) {
      await db.send(new DeleteCommand({ TableName: table, Key: { pk: `session#${token}`, sk: 's' } }));
    },
    async getProfile(userId) {
      const p = await get(`user#${userId}`, 'profile');
      if (!p) return null;
      const { pk: _pk, sk: _sk, ...rest } = p;
      return rest;
    },
    async updateProfile(userId, patch) {
      const keys = Object.keys(patch).filter((k) => patch[k] !== undefined);
      if (!keys.length) return;
      await db.send(new UpdateCommand({
        TableName: table,
        Key: { pk: `user#${userId}`, sk: 'profile' },
        UpdateExpression: `SET ${keys.map((_, i) => `#k${i} = :v${i}`).join(', ')}`,
        ExpressionAttributeNames: Object.fromEntries(keys.map((k, i) => [`#k${i}`, k])),
        ExpressionAttributeValues: Object.fromEntries(keys.map((k, i) => [`:v${i}`, patch[k]])),
      }));
    },
    async listTowns(userId) {
      const out = [];
      let ExclusiveStartKey;
      do {
        const r = await db.send(new QueryCommand({
          TableName: table,
          KeyConditionExpression: 'pk = :pk AND begins_with(sk, :t)',
          ExpressionAttributeValues: { ':pk': `user#${userId}`, ':t': 'town#' },
          ProjectionExpression: 'sk, #n, #d, updatedAt',
          ExpressionAttributeNames: { '#n': 'name', '#d': 'day' },
          ExclusiveStartKey,
        }));
        for (const it of r.Items ?? []) out.push({ key: it.sk.slice(5), name: it.name ?? '', day: it.day ?? 1, updatedAt: it.updatedAt ?? 0 });
        ExclusiveStartKey = r.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      return out;
    },
    async getTown(userId, key) {
      const t = await get(`user#${userId}`, `town#${key}`);
      return t ? { key, file: t.file, rev: t.rev, liveAt: t.liveAt ?? 0, name: t.name, day: t.day, updatedAt: t.updatedAt } : null;
    },
    async putTown(userId, key, item, rev) {
      try {
        await db.send(new PutCommand({
          TableName: table,
          Item: { pk: `user#${userId}`, sk: `town#${key}`, ...item, rev: rev + 1, updatedAt: now() },
          ConditionExpression: rev === 0 ? 'attribute_not_exists(pk)' : 'rev = :rev',
          ...(rev === 0 ? {} : { ExpressionAttributeValues: { ':rev': rev } }),
        }));
        return rev + 1;
      } catch (e) {
        if (e?.name !== 'ConditionalCheckFailedException') throw e;
        const cur = await get(`user#${userId}`, `town#${key}`);
        throw new Conflict(cur ? { file: cur.file, rev: cur.rev, liveAt: cur.liveAt ?? 0 } : null);
      }
    },
    async getCatalog(name) {
      const c = await get('catalog', name);
      return alive(c) ? c.data : null;
    },
    async putCatalog(name, data, expires) {
      await db.send(new PutCommand({ TableName: table, Item: { pk: 'catalog', sk: name, data, ttl: expires } }));
    },
  };
}
