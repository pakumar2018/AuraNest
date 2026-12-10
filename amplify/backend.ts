import { defineBackend } from '@aws-amplify/backend';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { storage } from './storage/resource';
import { ai } from './functions/ai/resource';
import { nestAdmin } from './functions/nest-admin/resource';

const backend = defineBackend({ auth, data, storage, ai, nestAdmin });

// The AI function may call Bedrock models, and nothing else.
backend.ai.resources.lambda.addToRolePolicy(new PolicyStatement({
  actions: ['bedrock:InvokeModel'],
  resources: ['arn:aws:bedrock:*::foundation-model/*', 'arn:aws:bedrock:*:*:inference-profile/*'],
}));

// nest-admin creates kids' sign-ins in this app's own user pool only.
const pool = backend.auth.resources.userPool;
backend.nestAdmin.addEnvironment('USER_POOL_ID', pool.userPoolId);
backend.nestAdmin.resources.lambda.addToRolePolicy(new PolicyStatement({
  actions: ['cognito-idp:AdminCreateUser', 'cognito-idp:AdminSetUserPassword'],
  resources: [pool.userPoolArn],
}));
