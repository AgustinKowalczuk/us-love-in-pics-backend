import { R2StorageProvider } from "./cloudflare-r2/r2.provider.js";

import type { StorageProvider } from "./storage.provider.js";
import type {
  CreateDownloadUrlInput,
  CreateUploadUrlInput,
  DeleteStorageObjectInput,
  GetStorageObjectMetadataInput,
  StorageObjectMetadata,
} from "./storage.types.js";

export class StorageService {
  constructor(
    private readonly provider: StorageProvider = new R2StorageProvider(),
  ) {}

  /**
   * Creates a signed URL for uploading a storage object.
   */
  async createUploadUrl(input: CreateUploadUrlInput): Promise<string> {
    return this.provider.createUploadUrl(input);
  }

  /**
   * Creates a signed URL for downloading a storage object.
   */
  async createDownloadUrl(input: CreateDownloadUrlInput): Promise<string> {
    return this.provider.createDownloadUrl(input);
  }

  /**
   * Retrieves an object's metadata from the configured storage provider.
   */
  async getObjectMetadata(
    input: GetStorageObjectMetadataInput,
  ): Promise<StorageObjectMetadata> {
    return this.provider.getObjectMetadata(input);
  }

  /**
   * Deletes an object from the configured storage provider.
   */
  async deleteObject(input: DeleteStorageObjectInput): Promise<void> {
    await this.provider.deleteObject(input);
  }
}

export const storageService = new StorageService();