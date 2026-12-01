import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

type StoredInput = {
  inputText:
    string | null;

  inputObjectKey:
    string | null;
};

type StoredOutput = {
  outputText:
    string | null;

  outputObjectKey:
    string | null;
};

type ReadInput = {
  inputText:
    string | null;

  inputObjectKey:
    string | null;
};

type ReadOutput = {
  outputText:
    string | null;

  outputObjectKey:
    string | null;
};

export class DataJobStorage {
  private readonly driver:
    'database' |
    's3';

  private readonly bucketName:
    string | null;

  private readonly s3:
    S3Client | null;

  constructor() {
    const rawDriver =
      (
        process.env
          .DATA_JOBS_STORAGE_DRIVER ??
        'database'
      )
        .trim()
        .toLowerCase();

    if (
      rawDriver !==
        'database' &&
      rawDriver !==
        's3'
    ) {
      throw new Error(
        'DATA_JOBS_STORAGE_DRIVER must be "database" or "s3"',
      );
    }

    this.driver =
      rawDriver;

    this.bucketName =
      process.env
        .DATA_JOBS_BUCKET
        ?.trim() ||
      null;

    if (
      this.driver ===
        's3' &&
      !this.bucketName
    ) {
      throw new Error(
        'DATA_JOBS_BUCKET is required when DATA_JOBS_STORAGE_DRIVER=s3',
      );
    }

    this.s3 =
      this.driver ===
      's3'
        ? new S3Client({})
        : null;
  }

  async storeImport(
    input: {
      organizationId:
        string;

      jobId:
        string;

      fileName:
        string;

      csv:
        string;
    },
  ): Promise<StoredInput> {
    if (
      this.driver ===
      'database'
    ) {
      return {
        inputText:
          input.csv,

        inputObjectKey:
          null,
      };
    }

    const objectKey =
      this.buildObjectKey(
        input.organizationId,
        input.jobId,
        'input',
        input.fileName,
      );

    await this.requireS3().send(
      new PutObjectCommand({
        Bucket:
          this.requireBucket(),

        Key:
          objectKey,

        Body:
          Buffer.from(
            input.csv,
            'utf8',
          ),

        ContentType:
          'text/csv; charset=utf-8',
      }),
    );

    return {
      inputText:
        null,

      inputObjectKey:
        objectKey,
    };
  }

  async readImport(
    input:
      ReadInput,
  ): Promise<string> {
    if (
      input.inputText !==
      null
    ) {
      return input.inputText;
    }

    if (
      !input.inputObjectKey
    ) {
      throw new Error(
        'Product import job has no input CSV',
      );
    }

    return this.readObject(
      input.inputObjectKey,
    );
  }

  async storeExport(
    input: {
      organizationId:
        string;

      jobId:
        string;

      fileName:
        string;

      csv:
        string;
    },
  ): Promise<StoredOutput> {
    if (
      this.driver ===
      'database'
    ) {
      return {
        outputText:
          input.csv,

        outputObjectKey:
          null,
      };
    }

    const objectKey =
      this.buildObjectKey(
        input.organizationId,
        input.jobId,
        'output',
        input.fileName,
      );

    await this.requireS3().send(
      new PutObjectCommand({
        Bucket:
          this.requireBucket(),

        Key:
          objectKey,

        Body:
          Buffer.from(
            input.csv,
            'utf8',
          ),

        ContentType:
          'text/csv; charset=utf-8',
      }),
    );

    return {
      outputText:
        null,

      outputObjectKey:
        objectKey,
    };
  }

  async readOutput(
    input:
      ReadOutput,
  ): Promise<string | null> {
    if (
      input.outputText !==
      null
    ) {
      return input.outputText;
    }

    if (
      !input.outputObjectKey
    ) {
      return null;
    }

    return this.readObject(
      input.outputObjectKey,
    );
  }

  async deleteObject(
    objectKey:
      string | null,
  ): Promise<void> {
    if (
      this.driver !==
        's3' ||
      !objectKey
    ) {
      return;
    }

    await this.requireS3().send(
      new DeleteObjectCommand({
        Bucket:
          this.requireBucket(),

        Key:
          objectKey,
      }),
    );
  }

  private async readObject(
    objectKey:
      string,
  ): Promise<string> {
    const response =
      await this.requireS3().send(
        new GetObjectCommand({
          Bucket:
            this.requireBucket(),

          Key:
            objectKey,
        }),
      );

    if (
      !response.Body
    ) {
      throw new Error(
        `S3 object has no body: ${objectKey}`,
      );
    }

    return response.Body
      .transformToString(
        'utf-8',
      );
  }

  private buildObjectKey(
    organizationId:
      string,

    jobId:
      string,

    direction:
      'input' |
      'output',

    fileName:
      string,
  ): string {
    const safeFileName =
      fileName
        .replace(
          /[^a-zA-Z0-9._-]+/gu,
          '_',
        )
        .slice(
          0,
          180,
        );

    return [
      'organizations',
      organizationId,
      'data-jobs',
      jobId,
      direction,
      safeFileName,
    ].join(
      '/',
    );
  }

  private requireBucket():
    string {
    if (
      !this.bucketName
    ) {
      throw new Error(
        'DATA_JOBS_BUCKET is not configured',
      );
    }

    return this.bucketName;
  }

  private requireS3():
    S3Client {
    if (
      !this.s3
    ) {
      throw new Error(
        'S3 storage is not enabled',
      );
    }

    return this.s3;
  }
}
