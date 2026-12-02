export interface CreateUploadUrlInput {
  storageKey: string;
  contentType: string;
  expiresInSeconds?: number;
}

export interface CreateDownloadUrlInput {
  storageKey: string;
  expiresInSeconds?: number;
}

export interface DeleteStorageObjectInput {
  storageKey: string;
}

export interface GetStorageObjectMetadataInput {
  storageKey: string;
}

export interface StorageObjectMetadata {
  contentType?: string;
  contentLength?: number;
  etag?: string;
}