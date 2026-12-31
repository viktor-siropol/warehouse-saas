import { createFieldKey, allowFieldEncryption } from './data-protection.ts';
import path from "node:path";

import {
  fileURLToPath,
} from "node:url";

import {
  Arn,
  Aws,
  CfnOutput,
  Duration,
  Fn,
  RemovalPolicy,
  Stack,
} from "aws-cdk-lib";

import type {
  StackProps,
} from "aws-cdk-lib";

import * as apigw from "aws-cdk-lib/aws-apigateway";

import * as apigwv2 from "aws-cdk-lib/aws-apigatewayv2";

import * as integrations from "aws-cdk-lib/aws-apigatewayv2-integrations";

import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";

import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecr from "aws-cdk-lib/aws-ecr";

import * as iam from "aws-cdk-lib/aws-iam";

import * as lambda from "aws-cdk-lib/aws-lambda";

import * as lambdaEventSources from "aws-cdk-lib/aws-lambda-event-sources";

import * as logs from "aws-cdk-lib/aws-logs";

import * as rds from "aws-cdk-lib/aws-rds";

import * as s3 from "aws-cdk-lib/aws-s3";

import * as scheduler from "aws-cdk-lib/aws-scheduler";

import * as schedulerTargets from "aws-cdk-lib/aws-scheduler-targets";

import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";

import * as ses from "aws-cdk-lib/aws-ses";

import * as sqs from "aws-cdk-lib/aws-sqs";

import {
  Construct,
} from "constructs";

export type WarehouseProductionStackProps =
  StackProps & {
    publicRegistrationEnabled: boolean;
    databaseDeletionProtection: boolean;
    asyncProcessingEnabled: boolean;
    previousApiImageUri?: string;
  };

export class WarehouseProductionStack
  extends Stack {
  constructor(
    scope:
      Construct,

    id:
      string,

    props:
      WarehouseProductionStackProps,
  ) {
    super(
      scope,
      id,
      props,
    );

    const currentDirectory =
      path.dirname(
        fileURLToPath(
          import.meta.url,
        ),
      );

    const repositoryRoot =
      path.resolve(
        currentDirectory,
        "../../..",
      );

    /*
     * =====================================================
     * NETWORK
     * =====================================================
     */

    const vpc =
      new ec2.Vpc(
        this,
        "Vpc",
        {
          vpcName:
            "warehouse-production",

          ipAddresses:
            ec2.IpAddresses.cidr(
              "10.20.0.0/16",
            ),

          maxAzs:
            2,

          natGateways:
            0,

          subnetConfiguration: [
            {
              name:
                "application",

              subnetType:
                ec2.SubnetType
                  .PRIVATE_ISOLATED,

              cidrMask:
                24,
            },
          ],
        },
      );

    // Optional production diagnostics. Enable explicitly after reviewing ingestion costs.
    const rejectedFlowLogs = this.node.tryGetContext('warehouseRejectedFlowLogs');
    if (rejectedFlowLogs === 'true' || rejectedFlowLogs === true) {
      const rejectedTraffic = new logs.LogGroup(this, 'RejectedTrafficLogs', {
        retention: logs.RetentionDays.ONE_WEEK,
      });
      new ec2.FlowLog(this, 'RejectedVpcTraffic', {
        resourceType: ec2.FlowLogResourceType.fromVpc(vpc),
        trafficType: ec2.FlowLogTrafficType.REJECT,
        destination: ec2.FlowLogDestination.toCloudWatchLogs(rejectedTraffic),
      });
    }

    const lambdaSecurityGroup =
      new ec2.SecurityGroup(
        this,
        "LambdaSecurityGroup",
        {
          vpc,

          description:
            "Warehouse production Lambda security group",

          allowAllOutbound:
            false,
        },
      );

    const databaseSecurityGroup =
      new ec2.SecurityGroup(
        this,
        "DatabaseSecurityGroup",
        {
          vpc,

          description:
            "Warehouse production PostgreSQL security group",

          allowAllOutbound:
            false,
        },
      );

    databaseSecurityGroup.addIngressRule(
      lambdaSecurityGroup,

      ec2.Port.tcp(
        5432,
      ),

      "Allow PostgreSQL only from Warehouse Lambda",
    );

    /*
     * S3 gateway endpoint.
     *
     * Lambda w isolated subnet może korzystać z S3
     * bez NAT Gateway.
     */
    vpc.addGatewayEndpoint(
      "S3GatewayEndpoint",
      {
        service:
          ec2
            .GatewayVpcEndpointAwsService
            .S3,

        subnets: [
          {
            subnetType:
              ec2.SubnetType
                .PRIVATE_ISOLATED,
          },
        ],
      },
    );

    /*
     * Publisher oraz domain worker muszą wywoływać
     * SQS API z isolated subnet.
     *
     * Dlatego potrzebujemy private interface endpoint.
     */
    const awsApiEndpointSecurityGroup =
      new ec2.SecurityGroup(
        this,
        "AwsApiEndpointSecurityGroup",
        {
          vpc,

          description:
            "Allow Warehouse Lambdas to reach private AWS API endpoints",

          allowAllOutbound:
            false,
        },
      );

    awsApiEndpointSecurityGroup.addIngressRule(
      lambdaSecurityGroup,

      ec2.Port.tcp(
        443,
      ),

      "Allow HTTPS from Warehouse Lambdas",
    );

    // Explicit destinations for the isolated production Lambda subnets.
    lambdaSecurityGroup.addEgressRule(databaseSecurityGroup, ec2.Port.tcp(5432), "PostgreSQL");
    lambdaSecurityGroup.addEgressRule(awsApiEndpointSecurityGroup, ec2.Port.tcp(443), "Private AWS APIs");
    // AWS-managed S3 prefix list for eu-central-1, verified against the gateway routes.
    lambdaSecurityGroup.addEgressRule(ec2.Peer.prefixList("pl-6ea54007"), ec2.Port.tcp(443), "Regional S3");
    vpc.addInterfaceEndpoint(
      "SqsInterfaceEndpoint",
      {
      open: false,
        service:
          ec2
            .InterfaceVpcEndpointAwsService
            .SQS,

        privateDnsEnabled:
          true,

        subnets: {
          subnetType:
            ec2.SubnetType
              .PRIVATE_ISOLATED,
        },

        securityGroups: [
          awsApiEndpointSecurityGroup,
        ],
      },
    );

    /*
     * =====================================================
     * SECRETS
     * =====================================================
     */

    const databaseSecret =
      new secretsmanager.Secret(
        this,
        "DatabaseSecret",
        {
          secretName:
            "/warehouse/production/database",

          generateSecretString: {
            secretStringTemplate:
              JSON.stringify({
                username:
                  "warehouse_app",
              }),

            generateStringKey:
              "password",

            passwordLength:
              40,

            excludePunctuation:
              true,
          },
        },
      );

    databaseSecret.applyRemovalPolicy(
      RemovalPolicy.RETAIN_ON_UPDATE_OR_DELETE,
    );

    const authSecret =
      new secretsmanager.Secret(
        this,
        "AuthSecret",
        {
          secretName:
            "/warehouse/production/auth",

          generateSecretString: {
            secretStringTemplate:
              JSON.stringify({}),

            generateStringKey:
              "JWT_ACCESS_SECRET",

            passwordLength:
              64,

            excludePunctuation:
              true,
          },
        },
      );

    authSecret.applyRemovalPolicy(
      RemovalPolicy.RETAIN_ON_UPDATE_OR_DELETE,
    );

    /*
     * =====================================================
     * DATABASE
     * =====================================================
     */

    const databaseEngine =
      rds.DatabaseInstanceEngine.postgres({
        version:
          rds.PostgresEngineVersion.of(
            "17.11",
            "17",
          ),
      });

    const parameterGroup =
      new rds.ParameterGroup(
        this,
        "DatabaseParameterGroup",
        {
          engine:
            databaseEngine,

          parameters: {
            "rds.force_ssl":
              "1",
          },
        },
      );

    const database =
      new rds.DatabaseInstance(
        this,
        "Database",
        {
          databaseName:
            "warehouse_db",

          engine:
            databaseEngine,

          credentials:
            rds.Credentials.fromSecret(
              databaseSecret,
            ),

          vpc,

          vpcSubnets: {
            subnetType:
              ec2.SubnetType
                .PRIVATE_ISOLATED,
          },

          securityGroups: [
            databaseSecurityGroup,
          ],

          publiclyAccessible:
            false,

          multiAz:
            false,

          instanceType:
            ec2.InstanceType.of(
              ec2.InstanceClass
                .BURSTABLE4_GRAVITON,

              ec2.InstanceSize
                .MICRO,
            ),

          allocatedStorage:
            20,

          maxAllocatedStorage:
            100,

          storageType:
            rds.StorageType
              .GP3,

          storageEncrypted:
            true,

          backupRetention:
            Duration.days(
              7,
            ),

          deleteAutomatedBackups:
            false,

          deletionProtection: props.databaseDeletionProtection,

          autoMinorVersionUpgrade:
            true,

          parameterGroup,

          removalPolicy:
            RemovalPolicy
              .SNAPSHOT,
        },
      );

    const databaseUrl =
      Fn.join(
        "",
        [
          "postgresql://warehouse_app:",

          databaseSecret
            .secretValueFromJson(
              "password",
            )
            .unsafeUnwrap(),

          "@",

          database
            .dbInstanceEndpointAddress,

          ":",

          database
            .dbInstanceEndpointPort,

          "/warehouse_db?schema=public&sslmode=require",
        ],
      );

    const jwtAccessSecret =
      authSecret
        .secretValueFromJson(
          "JWT_ACCESS_SECRET",
        )
        .unsafeUnwrap();

    /*
     * =====================================================
     * PRIVATE S3 DATA JOB STORAGE
     * =====================================================
     */

    const dataJobsBucket =
      new s3.Bucket(
        this,
        "DataJobsBucket",
        {
          blockPublicAccess:
            s3.BlockPublicAccess
              .BLOCK_ALL,

          encryption:
            s3.BucketEncryption
              .S3_MANAGED,

          enforceSSL:
            true,

          versioned:
            false,

          lifecycleRules: [
            {
              id:
                "ExpireDataJobObjects",

              enabled:
                true,

              expiration:
                Duration.days(
                  30,
                ),

              abortIncompleteMultipartUploadAfter:
                Duration.days(
                  1,
                ),
            },
          ],

          removalPolicy:
            RemovalPolicy.RETAIN,

          autoDeleteObjects:
            false,
        },
      );

    /*
     * =====================================================
     * SQS
     * =====================================================
     */

    const outboxDlq =
      new sqs.Queue(
        this,
        "OutboxDlq",
        {
          queueName:
            "warehouse-production-outbox-dlq",

          retentionPeriod:
            Duration.days(
              14,
            ),

          encryption:
            sqs.QueueEncryption
              .SQS_MANAGED,

          enforceSSL:
            true,
        },
      );

    const outboxQueue =
      new sqs.Queue(
        this,
        "OutboxQueue",
        {
          queueName:
            "warehouse-production-outbox",

          visibilityTimeout:
            Duration.minutes(
              7,
            ),

          retentionPeriod:
            Duration.days(
              4,
            ),

          encryption:
            sqs.QueueEncryption
              .SQS_MANAGED,

          enforceSSL:
            true,

          deadLetterQueue: {
            queue:
              outboxDlq,

            maxReceiveCount:
              5,
          },
        },
      );

    const dataJobsDlq =
      new sqs.Queue(
        this,
        "DataJobsDlq",
        {
          queueName:
            "warehouse-production-data-jobs-dlq",

          retentionPeriod:
            Duration.days(
              14,
            ),

          encryption:
            sqs.QueueEncryption
              .SQS_MANAGED,

          enforceSSL:
            true,
        },
      );

    const dataJobsQueue =
      new sqs.Queue(
        this,
        "DataJobsQueue",
        {
          queueName:
            "warehouse-production-data-jobs",

          /*
           * Worker timeout = 5 min.
           * 6 × 5 min = 30 min.
           */
          visibilityTimeout:
            Duration.minutes(
              30,
            ),

          retentionPeriod:
            Duration.days(
              4,
            ),

          encryption:
            sqs.QueueEncryption
              .SQS_MANAGED,

          enforceSSL:
            true,

          deadLetterQueue: {
            queue:
              dataJobsDlq,

            maxReceiveCount:
              5,
          },
        },
      );

    const emailDlq =
      new sqs.Queue(
        this,
        "EmailDlq",
        {
          queueName:
            "warehouse-production-email-dlq",

          retentionPeriod:
            Duration.days(
              14,
            ),

          encryption:
            sqs.QueueEncryption
              .SQS_MANAGED,

          enforceSSL:
            true,
        },
      );

    const emailQueue =
      new sqs.Queue(
        this,
        "EmailQueue",
        {
          queueName:
            "warehouse-production-email",

          visibilityTimeout:
            Duration.minutes(
              3,
            ),

          retentionPeriod:
            Duration.days(
              4,
            ),

          encryption:
            sqs.QueueEncryption
              .SQS_MANAGED,

          enforceSSL:
            true,

          deadLetterQueue: {
            queue:
              emailDlq,

            maxReceiveCount:
              5,
          },
        },
      );

    const schedulerDlq =
      new sqs.Queue(
        this,
        "SchedulerDlq",
        {
          queueName:
            "warehouse-production-scheduler-dlq",

          retentionPeriod:
            Duration.days(
              14,
            ),

          encryption:
            sqs.QueueEncryption
              .SQS_MANAGED,

          enforceSSL:
            true,
        },
      );

    /*
     * =====================================================
     * SES
     * =====================================================
     */

    const sesFromEmail =
      "viktor.siropol.w@gmail.com";

    const sesIdentity =
      new ses.EmailIdentity(
        this,
        "SesSenderIdentity",
        {
          identity:
            ses.Identity.email(
              sesFromEmail,
            ),
        },
      );

    /*
     * =====================================================
     * COMMON APP ENV
     * =====================================================
     */

    const baseApplicationEnvironment = {
      NODE_ENV: "production",
      NODE_EXTRA_CA_CERTS: "/var/runtime/ca-cert.pem",

      DATABASE_URL:
        databaseUrl,

      JWT_ACCESS_SECRET:
        jwtAccessSecret,

      JWT_ACCESS_TTL_SECONDS:
        "900",

      JWT_ISSUER:
        "warehouse-api",

      JWT_AUDIENCE:
        "warehouse-web",

      REFRESH_SESSION_TTL_DAYS:
        "30",

      DEV_SEED_ENABLED:
        "false",

      LOG_FORMAT:
        "json",

      SLOW_REQUEST_MS:
        "1000",

      OPERATIONS_PENDING_WARN_SECONDS:
        "60",

      /*
       * Timer-based workers nigdy nie działają
       * w production API/worker Lambda.
       */
      OUTBOX_WORKER_ENABLED:
        "false",

      DATA_JOBS_WORKER_ENABLED:
        "false",
    };

    const commonApplicationEnvironment = {
      ...baseApplicationEnvironment,
      ASYNC_TRANSPORT:
        "aws",

      DATA_JOBS_STORAGE_DRIVER:
        "s3",

      DATA_JOBS_BUCKET:
        dataJobsBucket
          .bucketName,

      OUTBOX_MAX_ATTEMPTS:
        "5",

      OUTBOX_BATCH_SIZE:
        "20",

      OUTBOX_LOCK_TIMEOUT_MS:
        "60000",

      DATA_JOBS_MAX_ATTEMPTS:
        "5",

      DATA_JOBS_LOCK_TIMEOUT_MS:
        "300000",
    };

    /*
     * =====================================================
     * LOG GROUPS
     * =====================================================
     */

    const apiLogGroup =
      new logs.LogGroup(
        this,
        "ApiLogGroup",
        {
          retention:
            logs.RetentionDays
              .ONE_MONTH,

          removalPolicy:
            RemovalPolicy.RETAIN,
        },
      );

    const publisherLogGroup =
      new logs.LogGroup(
        this,
        "PublisherLogGroup",
        {
          retention:
            logs.RetentionDays
              .ONE_MONTH,

          removalPolicy:
            RemovalPolicy.RETAIN,
        },
      );

    const outboxWorkerLogGroup =
      new logs.LogGroup(
        this,
        "OutboxWorkerLogGroup",
        {
          retention:
            logs.RetentionDays
              .ONE_MONTH,

          removalPolicy:
            RemovalPolicy.RETAIN,
        },
      );

    const dataJobWorkerLogGroup =
      new logs.LogGroup(
        this,
        "DataJobWorkerLogGroup",
        {
          retention:
            logs.RetentionDays
              .ONE_MONTH,

          removalPolicy:
            RemovalPolicy.RETAIN,
        },
      );

    const emailWorkerLogGroup =
      new logs.LogGroup(
        this,
        "EmailWorkerLogGroup",
        {
          retention:
            logs.RetentionDays
              .ONE_MONTH,

          removalPolicy:
            RemovalPolicy.RETAIN,
        },
      );

    /*
     * =====================================================
     * API LAMBDA
     * =====================================================
     */

    // Migration phase: reuse the exact currently deployed application images.
    // The migration runner remains a fresh image in both phases.
    const applicationNames = ["api", "outbox-publisher", "outbox-worker", "data-job-worker", "email-worker"] as const;
    const pinsRaw = process.env.WAREHOUSE_PINNED_APP_IMAGES;
    const pins = pinsRaw ? JSON.parse(pinsRaw) as Record<string, string> : undefined;
    if (pins && (props.previousApiImageUri || Object.keys(pins).length !== applicationNames.length ||
      applicationNames.some(name => typeof pins[name] !== "string"))) {
      throw new Error("Migration phase requires exactly five application image digests");
    }
    const pinnedApplicationCode = (name: typeof applicationNames[number], cmd?: string[]) => {
      if (!pins) return undefined;
      const match = /^(\d{12})\.dkr\.ecr\.([a-z0-9-]+)\.amazonaws\.com\/([a-z0-9._/-]+)@(sha256:[a-f0-9]{64})$/.exec(pins[name]);
      if (!match || match[1] !== this.account || match[2] !== this.region) {
        throw new Error(`Invalid migration phase image digest for ${name}`);
      }
      const [, , , repositoryName, digest] = match;
      return lambda.DockerImageCode.fromEcr(
        ecr.Repository.fromRepositoryName(this, `Pinned-${name}`, repositoryName),
        { tagOrDigest: digest, ...(cmd ? { cmd } : {}) },
      );
    };

    let previousApiCode: lambda.DockerImageCode | undefined;
    if (props.previousApiImageUri) {
      const match = /^(\d{12})\.dkr\.ecr\.([a-z0-9-]+)\.amazonaws\.com\/([a-z0-9._/-]+)@(sha256:[a-f0-9]{64})$/.exec(props.previousApiImageUri);
      if (!match || match[1] !== this.account || match[2] !== this.region) {
        throw new Error("previousApiImageUri must be a digest-pinned ECR image in this account and region");
      }
      const [, , , repositoryName, digest] = match;
      previousApiCode = lambda.DockerImageCode.fromEcr(
        ecr.Repository.fromRepositoryName(this, "PreviousApiImageRepository", repositoryName),
        { tagOrDigest: digest },
      );
    }

        const apiFunction =
      new lambda.DockerImageFunction(
        this,
        "ApiFunction",
        {
          functionName:
            "warehouse-production-api",

          description:
            "Warehouse SaaS production NestJS API",

          code:
            pinnedApplicationCode("api") ?? previousApiCode ?? lambda.DockerImageCode
              .fromImageAsset(
                repositoryRoot,
                {
                  file:
                    "apps/api/Dockerfile.lambda",
                  exclude: ["apps/infra/cdk.out", "apps/infra/cdk.out/**"],
                },
              ),

          architecture:
            lambda.Architecture
              .X86_64,

          memorySize:
            1024,

          timeout:
            Duration.seconds(
              28,
            ),

          vpc,

          vpcSubnets: {
            subnetType:
              ec2.SubnetType
                .PRIVATE_ISOLATED,
          },

          securityGroups: [
            lambdaSecurityGroup,
          ],

          logGroup:
            apiLogGroup,

          environment: {
            ...(previousApiCode ? baseApplicationEnvironment : commonApplicationEnvironment),

            PUBLIC_REGISTRATION_ENABLED:
              props
                .publicRegistrationEnabled
                ? "true"
                : "false",
          },
        },
      );

    dataJobsBucket.grantReadWrite(
      apiFunction,
    );

    /*
     * =====================================================
     * OUTBOX PUBLISHER
     * =====================================================
     */

    // Provision separately from switching the application storage format.
    const fieldStage = this.node.tryGetContext('warehouseFieldStage') ?? 'prepare';
    if (fieldStage !== undefined && fieldStage !== 'off' && fieldStage !== 'prepare') {
      throw new Error('Unsupported warehouseFieldStage');
    }
    if (fieldStage === 'prepare') {
      const fieldKey = createFieldKey(this);
      const executionRole = apiFunction.role;
      if (!(executionRole instanceof iam.Role)) throw new Error('Expected a local API role');
      allowFieldEncryption(this, 'ApiFieldPolicy', executionRole, fieldKey);
      vpc.addInterfaceEndpoint('FieldKmsEndpoint', {
        service: ec2.InterfaceVpcEndpointAwsService.KMS,
        privateDnsEnabled: true,
        subnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
        securityGroups: [awsApiEndpointSecurityGroup],
        open: false,
      });
      apiFunction.addEnvironment('WH_PROTECTION_ACCOUNT', this.account);
      apiFunction.addEnvironment('WH_FIELD_KEY_ARN', fieldKey.keyArn);
      apiFunction.addEnvironment('WH_CONTACT_STORAGE', 'strict');
      vpc.addInterfaceEndpoint('RuntimeSecretsEndpoint', {
        service: ec2.InterfaceVpcEndpointAwsService.SECRETS_MANAGER,
        privateDnsEnabled: true,
        subnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
        securityGroups: [awsApiEndpointSecurityGroup],
        open: false,
      });
      apiFunction.addToRolePolicy(new iam.PolicyStatement({
        actions: ['secretsmanager:GetSecretValue'],
        resources: [databaseSecret.secretArn, authSecret.secretArn],
        conditions: { StringEquals: { 'secretsmanager:VersionStage': 'AWSCURRENT' } },
      }));
      apiFunction.addEnvironment('WH_AUTH_SECRET_ARN', authSecret.secretArn);
      apiFunction.addEnvironment('WH_DATABASE_SECRET_ARN', databaseSecret.secretArn);
      apiFunction.addEnvironment('WH_API_SECRET_MODE', 'runtime');
    }

    const outboxPublisherFunction =
      new lambda.DockerImageFunction(
        this,
        "OutboxPublisherFunction",
        {
          functionName:
            "warehouse-production-outbox-publisher",

          description:
            "Publishes PostgreSQL transactional outbox events to SQS",

          code:
            pinnedApplicationCode("outbox-publisher", ["apps/api/dist/aws/outbox-publisher.handler"]) ?? lambda.DockerImageCode
              .fromImageAsset(
                repositoryRoot,
                {
                  file:
                    "apps/api/Dockerfile.lambda",
                  exclude: ["apps/infra/cdk.out", "apps/infra/cdk.out/**"],

                  cmd: [
                    "apps/api/dist/aws/outbox-publisher.handler",
                  ],
                },
              ),

          architecture:
            lambda.Architecture
              .X86_64,

          memorySize:
            512,

          timeout:
            Duration.seconds(
              60,
            ),

          vpc,

          vpcSubnets: {
            subnetType:
              ec2.SubnetType
                .PRIVATE_ISOLATED,
          },

          securityGroups: [
            lambdaSecurityGroup,
          ],

          logGroup:
            publisherLogGroup,

          environment: {
            ...commonApplicationEnvironment,

            OUTBOX_DOMAIN_QUEUE_URL:
              outboxQueue
                .queueUrl,

            DATA_JOB_QUEUE_URL:
              dataJobsQueue
                .queueUrl,
          },
        },
      );

    outboxQueue.grantSendMessages(
      outboxPublisherFunction,
    );

    dataJobsQueue.grantSendMessages(
      outboxPublisherFunction,
    );

    /*
     * =====================================================
     * OUTBOX DOMAIN WORKER
     * =====================================================
     */

    const outboxWorkerFunction =
      new lambda.DockerImageFunction(
        this,
        "OutboxWorkerFunction",
        {
          functionName:
            "warehouse-production-outbox-worker",

          description:
            "Processes Warehouse domain events from SQS",

          code:
            pinnedApplicationCode("outbox-worker", ["apps/api/dist/aws/outbox-worker.handler"]) ?? lambda.DockerImageCode
              .fromImageAsset(
                repositoryRoot,
                {
                  file:
                    "apps/api/Dockerfile.lambda",
                  exclude: ["apps/infra/cdk.out", "apps/infra/cdk.out/**"],

                  cmd: [
                    "apps/api/dist/aws/outbox-worker.handler",
                  ],
                },
              ),

          architecture:
            lambda.Architecture
              .X86_64,

          memorySize:
            1024,

          timeout:
            Duration.seconds(
              60,
            ),

          vpc,

          vpcSubnets: {
            subnetType:
              ec2.SubnetType
                .PRIVATE_ISOLATED,
          },

          securityGroups: [
            lambdaSecurityGroup,
          ],

          logGroup:
            outboxWorkerLogGroup,

          environment: {
            ...commonApplicationEnvironment,

            EMAIL_QUEUE_URL:
              emailQueue
                .queueUrl,
          },
        },
      );

    emailQueue.grantSendMessages(
      outboxWorkerFunction,
    );

    outboxWorkerFunction.addEventSource(
      new lambdaEventSources.SqsEventSource(
        outboxQueue,
        {
          enabled: props.asyncProcessingEnabled,
          batchSize:
            10,

          maxBatchingWindow:
            Duration.seconds(
              5,
            ),

          maxConcurrency:
            2,

          reportBatchItemFailures:
            true,
        },
      ),
    );

    /*
     * =====================================================
     * DATA JOB WORKER
     * =====================================================
     */

    const dataJobWorkerFunction =
      new lambda.DockerImageFunction(
        this,
        "DataJobWorkerFunction",
        {
          functionName:
            "warehouse-production-data-job-worker",

          description:
            "Processes asynchronous Warehouse data jobs",

          code:
            pinnedApplicationCode("data-job-worker", ["apps/api/dist/aws/data-job-worker.handler"]) ?? lambda.DockerImageCode
              .fromImageAsset(
                repositoryRoot,
                {
                  file:
                    "apps/api/Dockerfile.lambda",
                  exclude: ["apps/infra/cdk.out", "apps/infra/cdk.out/**"],

                  cmd: [
                    "apps/api/dist/aws/data-job-worker.handler",
                  ],
                },
              ),

          architecture:
            lambda.Architecture
              .X86_64,

          memorySize:
            1024,

          timeout:
            Duration.minutes(
              5,
            ),

          vpc,

          vpcSubnets: {
            subnetType:
              ec2.SubnetType
                .PRIVATE_ISOLATED,
          },

          securityGroups: [
            lambdaSecurityGroup,
          ],

          logGroup:
            dataJobWorkerLogGroup,

          environment: {
            ...commonApplicationEnvironment,
          },
        },
      );

    dataJobsBucket.grantReadWrite(
      dataJobWorkerFunction,
    );

    dataJobWorkerFunction.addEventSource(
      new lambdaEventSources.SqsEventSource(
        dataJobsQueue,
        {
          enabled: props.asyncProcessingEnabled,
          batchSize:
            2,

          maxBatchingWindow:
            Duration.seconds(
              5,
            ),

          maxConcurrency:
            2,

          reportBatchItemFailures:
            true,
        },
      ),
    );

    /*
     * =====================================================
     * EMAIL WORKER
     * =====================================================
     */

    const emailWorkerFunction =
      new lambda.DockerImageFunction(
        this,
        "EmailWorkerFunction",
        {
          functionName:
            "warehouse-production-email-worker",

          description:
            "Sends Warehouse transactional notification emails through SES",

          code:
            pinnedApplicationCode("email-worker", ["apps/api/dist/aws/notification-email.handler"]) ?? lambda.DockerImageCode
              .fromImageAsset(
                repositoryRoot,
                {
                  file:
                    "apps/api/Dockerfile.lambda",
                  exclude: ["apps/infra/cdk.out", "apps/infra/cdk.out/**"],

                  cmd: [
                    "apps/api/dist/aws/notification-email.handler",
                  ],
                },
              ),

          architecture:
            lambda.Architecture
              .X86_64,

          memorySize:
            512,

          timeout:
            Duration.seconds(
              30,
            ),

          /*
           * Celowo NIE wkładamy tej Lambdy do VPC.
           *
           * Nie potrzebuje RDS.
           * Potrzebuje tylko SES.
           */
          logGroup:
            emailWorkerLogGroup,

          environment: {
            NODE_ENV:
              "production",

            SES_FROM_EMAIL:
              sesFromEmail,
          },
        },
      );

    sesIdentity.grantSendEmail(
      emailWorkerFunction,
    );

    emailWorkerFunction.addEventSource(
      new lambdaEventSources.SqsEventSource(
        emailQueue,
        {
          enabled: props.asyncProcessingEnabled,
          batchSize:
            10,

          maxBatchingWindow:
            Duration.seconds(
              5,
            ),

          maxConcurrency:
            2,

          reportBatchItemFailures:
            true,
        },
      ),
    );

    /*
     * =====================================================
     * EVENTBRIDGE SCHEDULER
     * =====================================================
     */

    const outboxPublisherSchedule =
      new scheduler.Schedule(
        this,
        "OutboxPublisherSchedule",
        {
          enabled: props.asyncProcessingEnabled,
          scheduleName:
            "warehouse-production-outbox-publisher",

          description:
            "Poll Warehouse transactional outbox and publish pending events",

          schedule:
            scheduler
              .ScheduleExpression
              .rate(
                Duration.minutes(
                  1,
                ),
              ),

          target:
            new schedulerTargets
              .LambdaInvoke(
                outboxPublisherFunction,
                {
                  deadLetterQueue:
                    schedulerDlq,

                  retryAttempts:
                    2,

                  maxEventAge:
                    Duration.minutes(
                      5,
                    ),
                },
              ),
        },
      );

    /*
     * =====================================================
     * MIGRATION LAMBDA
     * =====================================================
     */

    const migrationLogGroup =
      new logs.LogGroup(
        this,
        "MigrationLogGroup",
        {
          retention:
            logs.RetentionDays
              .ONE_MONTH,

          removalPolicy:
            RemovalPolicy.RETAIN,
        },
      );

    const migrationFunction =
      new lambda.DockerImageFunction(
        this,
        "MigrationFunction",
        {
          functionName:
            "warehouse-production-migrate",

          description:
            "Warehouse production Prisma migration runner",

          code:
            lambda.DockerImageCode
              .fromImageAsset(
                repositoryRoot,
                {
                  file:
                    "apps/api/Dockerfile.migrate",
                  exclude: ["apps/infra/cdk.out", "apps/infra/cdk.out/**"],
                },
              ),

          architecture:
            lambda.Architecture
              .X86_64,

          memorySize:
            1024,

          timeout:
            Duration.minutes(
              5,
            ),

          vpc,

          vpcSubnets: {
            subnetType:
              ec2.SubnetType
                .PRIVATE_ISOLATED,
          },

          securityGroups: [
            lambdaSecurityGroup,
          ],

          logGroup:
            migrationLogGroup,

          environment: {
            NODE_ENV:
              "production",
            NODE_EXTRA_CA_CERTS: "/var/runtime/ca-cert.pem",

            DATABASE_URL:
              databaseUrl,

            DEV_SEED_ENABLED:
              "false",
          },
        },
      );

    /*
     * =====================================================
     * API GATEWAY
     * =====================================================
     */

    const apiIntegration =
      new integrations
        .HttpLambdaIntegration(
          "WarehouseApiIntegration",
          apiFunction,
          {
            payloadFormatVersion:
              apigwv2
                .PayloadFormatVersion
                .VERSION_2_0,

            timeout:
              Duration.seconds(
                28,
              ),
          },
        );

    const httpApi =
      new apigwv2.HttpApi(
        this,
        "HttpApi",
        {
          apiName:
            "warehouse-production-api",

          createDefaultStage:
            false,

          defaultIntegration:
            apiIntegration,
        },
      );

    const apiGatewayLogGroup =
      new logs.LogGroup(
        this,
        "ApiGatewayLogGroup",
        {
          retention:
            logs.RetentionDays
              .ONE_MONTH,

          removalPolicy:
            RemovalPolicy.RETAIN,
        },
      );

    new apigwv2.HttpStage(
      this,
      "DefaultStage",
      {
        httpApi,

        stageName:
          "$default",

        autoDeploy:
          true,

        detailedMetricsEnabled:
          true,

        throttle: {
          rateLimit:
            20,

          burstLimit:
            40,
        },

        accessLogSettings: {
          destination:
            new apigwv2
              .LogGroupLogDestination(
                apiGatewayLogGroup,
              ),

          format:
            apigw.AccessLogFormat
              .custom(
                JSON.stringify({
                  requestId:
                    "$context.requestId",

                  requestTime:
                    "$context.requestTime",

                  httpMethod:
                    "$context.httpMethod",

                  routeKey:
                    "$context.routeKey",

                  status:
                    "$context.status",

                  responseLength:
                    "$context.responseLength",

                  integrationErrorMessage:
                    "$context.integrationErrorMessage",
                }),
              ),
        },
      },
    );

    /*
     * =====================================================
     * CLOUDWATCH ALARMS
     * =====================================================
     */

    new cloudwatch.Alarm(
      this,
      "OutboxDlqAlarm",
      {
        alarmDescription:
          "Warehouse Outbox DLQ contains messages",

        metric:
          outboxDlq
            .metricApproximateNumberOfMessagesVisible({
              period:
                Duration.minutes(
                  1,
                ),
            }),

        threshold:
          1,

        evaluationPeriods:
          1,

        comparisonOperator:
          cloudwatch
            .ComparisonOperator
            .GREATER_THAN_OR_EQUAL_TO_THRESHOLD,

        treatMissingData:
          cloudwatch
            .TreatMissingData
            .NOT_BREACHING,
      },
    );

    new cloudwatch.Alarm(
      this,
      "DataJobsDlqAlarm",
      {
        alarmDescription:
          "Warehouse DataJobs DLQ contains messages",

        metric:
          dataJobsDlq
            .metricApproximateNumberOfMessagesVisible({
              period:
                Duration.minutes(
                  1,
                ),
            }),

        threshold:
          1,

        evaluationPeriods:
          1,

        comparisonOperator:
          cloudwatch
            .ComparisonOperator
            .GREATER_THAN_OR_EQUAL_TO_THRESHOLD,

        treatMissingData:
          cloudwatch
            .TreatMissingData
            .NOT_BREACHING,
      },
    );

    new cloudwatch.Alarm(
      this,
      "EmailDlqAlarm",
      {
        alarmDescription:
          "Warehouse Email DLQ contains messages",

        metric:
          emailDlq
            .metricApproximateNumberOfMessagesVisible({
              period:
                Duration.minutes(
                  1,
                ),
            }),

        threshold:
          1,

        evaluationPeriods:
          1,

        comparisonOperator:
          cloudwatch
            .ComparisonOperator
            .GREATER_THAN_OR_EQUAL_TO_THRESHOLD,

        treatMissingData:
          cloudwatch
            .TreatMissingData
            .NOT_BREACHING,
      },
    );

    new cloudwatch.Alarm(
      this,
      "OutboxQueueAgeAlarm",
      {
        alarmDescription:
          "Warehouse Outbox queue has old messages",

        metric:
          outboxQueue
            .metricApproximateAgeOfOldestMessage({
              period:
                Duration.minutes(
                  5,
                ),
            }),

        threshold:
          300,

        evaluationPeriods:
          2,

        comparisonOperator:
          cloudwatch
            .ComparisonOperator
            .GREATER_THAN_THRESHOLD,

        treatMissingData:
          cloudwatch
            .TreatMissingData
            .NOT_BREACHING,
      },
    );

    new cloudwatch.Alarm(
      this,
      "DataJobsQueueAgeAlarm",
      {
        alarmDescription:
          "Warehouse DataJobs queue has old messages",

        metric:
          dataJobsQueue
            .metricApproximateAgeOfOldestMessage({
              period:
                Duration.minutes(
                  5,
                ),
            }),

        threshold:
          600,

        evaluationPeriods:
          2,

        comparisonOperator:
          cloudwatch
            .ComparisonOperator
            .GREATER_THAN_THRESHOLD,

        treatMissingData:
          cloudwatch
            .TreatMissingData
            .NOT_BREACHING,
      },
    );

    new cloudwatch.Alarm(
      this,
      "OutboxWorkerErrorsAlarm",
      {
        alarmDescription:
          "Warehouse Outbox worker has Lambda errors",

        metric:
          outboxWorkerFunction
            .metricErrors({
              period:
                Duration.minutes(
                  5,
                ),
            }),

        threshold:
          1,

        evaluationPeriods:
          1,

        comparisonOperator:
          cloudwatch
            .ComparisonOperator
            .GREATER_THAN_OR_EQUAL_TO_THRESHOLD,

        treatMissingData:
          cloudwatch
            .TreatMissingData
            .NOT_BREACHING,
      },
    );

    /*
     * =====================================================
     * GITHUB OIDC
     * =====================================================
     */

    const githubDeployRole = new iam.Role(this, "GithubProductionDeployRole", {
      roleName: "WarehouseGithubProductionDeployRole",

      description:
        "GitHub Actions OIDC deployment role for Warehouse production",

      assumedBy: new iam.WebIdentityPrincipal(
        `arn:aws:iam::${Aws.ACCOUNT_ID}:oidc-provider/token.actions.githubusercontent.com`,
        {
          StringEquals: {
            "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          },
          StringLike: {
            "token.actions.githubusercontent.com:sub":
              "repo:viktor-siropol@116218242/warehouse-saas@1348775604:environment:production",
          },
        },
      ),

      maxSessionDuration: Duration.hours(1),
    });

    const bootstrapRoleArn =
      Arn.format(
        {
          service:
            "iam",

          region:
            "",

          account:
            Aws.ACCOUNT_ID,

          resource:
            "role",

          resourceName:
            `cdk-hnb659fds-*-${Aws.ACCOUNT_ID}-${Aws.REGION}`,
        },
        this,
      );

    githubDeployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          "sts:AssumeRole",
        ],

        resources: [
          bootstrapRoleArn,
        ],
      }),
    );

    const bootstrapVersionParameterArn =
      Arn.format(
        {
          service:
            "ssm",

          account:
            Aws.ACCOUNT_ID,

          region:
            Aws.REGION,

          resource:
            "parameter",

          resourceName:
            "cdk-bootstrap/hnb659fds/version",
        },
        this,
      );

    githubDeployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          "ssm:GetParameter",
        ],

        resources: [
          bootstrapVersionParameterArn,
        ],
      }),
    );

    migrationFunction.grantInvoke(
      githubDeployRole,
    );

    /*
     * =====================================================
     * OUTPUTS
     * =====================================================
     */

    new CfnOutput(
      this,
      "ApiUrl",
      {
        value:
          httpApi.apiEndpoint,
      },
    );

    new CfnOutput(
      this,
      "MigrationFunctionName",
      {
        value:
          migrationFunction
            .functionName,
      },
    );

    new CfnOutput(
      this,
      "GithubDeployRoleArn",
      {
        value:
          githubDeployRole
            .roleArn,
      },
    );

    new CfnOutput(
      this,
      "AwsRegion",
      {
        value:
          this.region,
      },
    );

    new CfnOutput(
      this,
      "DataJobsBucketName",
      {
        value:
          dataJobsBucket
            .bucketName,
      },
    );

    new CfnOutput(
      this,
      "OutboxQueueUrl",
      {
        value:
          outboxQueue.queueUrl,
      },
    );

    new CfnOutput(
      this,
      "OutboxDlqUrl",
      {
        value:
          outboxDlq.queueUrl,
      },
    );

    new CfnOutput(
      this,
      "DataJobsQueueUrl",
      {
        value:
          dataJobsQueue
            .queueUrl,
      },
    );

    new CfnOutput(
      this,
      "DataJobsDlqUrl",
      {
        value:
          dataJobsDlq
            .queueUrl,
      },
    );

    new CfnOutput(
      this,
      "EmailQueueUrl",
      {
        value:
          emailQueue.queueUrl,
      },
    );

    new CfnOutput(
      this,
      "EmailDlqUrl",
      {
        value:
          emailDlq.queueUrl,
      },
    );

    new CfnOutput(
      this,
      "SchedulerDlqUrl",
      {
        value:
          schedulerDlq
            .queueUrl,
      },
    );

    new CfnOutput(
      this,
      "OutboxPublisherFunctionName",
      {
        value:
          outboxPublisherFunction
            .functionName,
      },
    );

    new CfnOutput(
      this,
      "OutboxWorkerFunctionName",
      {
        value:
          outboxWorkerFunction
            .functionName,
      },
    );

    new CfnOutput(
      this,
      "DataJobWorkerFunctionName",
      {
        value:
          dataJobWorkerFunction
            .functionName,
      },
    );

    new CfnOutput(
      this,
      "EmailWorkerFunctionName",
      {
        value:
          emailWorkerFunction
            .functionName,
      },
    );

    new CfnOutput(
      this,
      "OutboxPublisherScheduleName",
      {
        value:
          outboxPublisherSchedule
            .scheduleName,
      },
    );

    new CfnOutput(
      this,
      "SesFromEmail",
      {
        value:
          sesFromEmail,
      },
    );
  }
}
