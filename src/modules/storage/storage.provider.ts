import type {
  CreateDownloadUrlInput,
  CreateUploadUrlInput,
  DeleteStorageObjectInput,
  GetStorageObjectMetadataInput,
  StorageObjectMetadata,
} from "./storage.types.js";

export interface StorageProvider {
  createUploadUrl(input: CreateUploadUrlInput): Promise<string>;
  createDownloadUrl(input: CreateDownloadUrlInput): Promise<string>;
  getObjectMetadata(
    input: GetStorageObjectMetadataInput,
  ): Promise<StorageObjectMetadata>;
  deleteObject(input: DeleteStorageObjectInput): Promise<void>;
}