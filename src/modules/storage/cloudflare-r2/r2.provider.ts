import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { env } from "../../../config/env.js";
import { r2Client } from "./r2.client.js";

import type { StorageProvider } from "../storage.provider.js";
import type {
  CreateDownloadUrlInput,
  CreateUploadUrlInput,
  DeleteStorageObjectInput,
  GetStorageObjectMetadataInput,
  StorageObjectMetadata,
} from "../storage.types.js";

export class R2StorageProvider implements StorageProvider {
  constructor(
    private readonly client: S3Client = r2Client,
    private readonly bucketName: string = env.R2_BUCKET_NAME,
  ) {}

  /**
   * Generates a signed URL for uploading an object.
   */
  async createUploadUrl({
    storageKey,
    contentType,
    expiresInSeconds = env.R2_PRESIGNED_URL_EXPIRES_IN,
  }: CreateUploadUrlInput): Promise<string> {
    const command = new PutObjectCommand({
      Bucket: this.bucketName,
      Key: storageKey,
      ContentType: contentType,
    });

    return getSignedUrl(this.client, command, {
      expiresIn: expiresInSeconds,
    });
  }

  /**
   * Generates a signed URL for downloading an object.
   */
  async createDownloadUrl({
    storageKey,
    expiresInSeconds = env.R2_PRESIGNED_URL_EXPIRES_IN,
  }: CreateDownloadUrlInput): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucketName,
      Key: storageKey,
    });

    return getSignedUrl(this.client, command, {
      expiresIn: expiresInSeconds,
    });
  }

  /**
   * Retrieves an object's metadata from storage.
   */
  async getObjectMetadata({
    storageKey,
  }: GetStorageObjectMetadataInput): Promise<StorageObjectMetadata> {
    const command = new HeadObjectCommand({
      Bucket: this.bucketName,
      Key: storageKey,
    });

    const result = await this.client.send(command);

    return {
      contentType: result.ContentType,
      contentLength: result.ContentLength,
      etag: result.ETag,
    };
  }

  /**
   * Deletes an object from the storage bucket.
   */
  async deleteObject({
    storageKey,
  }: DeleteStorageObjectInput): Promise<void> {
    const command = new DeleteObjectCommand({
      Bucket: this.bucketName,
      Key: storageKey,
    });

    await this.client.send(command);
  }
}