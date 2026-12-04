// Lambda entry point. Configuration comes from the environment set by infra/api.tf.
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { createHandler } from './handler.mjs';
import { createDynamoStore } from './store-dynamo.mjs';

const env = process.env;
let appkey; // fetched once per Lambda instance
const ssm = new SSMClient({});

export const handler = createHandler({
  store: createDynamoStore(env.TABLE_NAME),
  appkey: async () => {
    appkey ??= ssm.send(new GetParameterCommand({ Name: env.APPKEY_PARAM, WithDecryption: true }))
      .then((r) => r.Parameter?.Value ?? '')
      .catch((e) => { appkey = undefined; throw e; });
    return appkey;
  },
  myhordes: env.MYHORDES_URL || undefined,
  originSecret: env.ORIGIN_SECRET,
  origins: (env.SITE_ORIGINS ?? '').split(',').filter(Boolean),
});
