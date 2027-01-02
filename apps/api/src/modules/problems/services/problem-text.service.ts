import { Injectable } from '@nestjs/common';
import type { CurrentUserData } from '../../../common/decorators/current-user.decorator.js';
import { ApiError } from '../../../common/errors/api-error.js';
import { encodeId } from '../../../common/utils/ids.js';
import { AssetsService } from '../../assets/services/assets.service.js';
import { imageIdsIn, imagesIn, tidyText } from '../domain/problem-text.js';

interface ProblemText {
  assignment?: string;
  result?: string | null;
}

/**
 * What a problem's text goes through before it is saved (D-68): tidy, then check every image. The length is already
 * checked by the contract. A bad image refuses the save instead of being removed, so a picture never disappears
 * unnoticed. Linking the images is the last step, done with the save: ProblemAttachmentsService.syncText.
 */
@Injectable()
export class ProblemTextService {
  constructor(private readonly assets: AssetsService) {}

  /** The fields that were sent, tidied; 400 VALIDATION_FAILED when one of them can't be saved. */
  async prepare(user: CurrentUserData, sent: ProblemText): Promise<ProblemText> {
    const out: ProblemText = {};
    if (sent.assignment !== undefined) {
      out.assignment = tidyText(sent.assignment);
      if (out.assignment === '') throw ApiError.badRequest('assignment: must not be empty');
    }
    if (sent.result !== undefined) out.result = sent.result === null ? null : tidyText(sent.result);

    for (const [field, text] of Object.entries(out)) if (text) this.assertSources(field, text);
    await this.assertInLibrary(user, imageIdsIn(out.assignment ?? null, out.result ?? null));
    return out;
  }

  private assertSources(field: string, text: string): void {
    for (const image of imagesIn(text)) {
      if (image.kind === 'unfinished') {
        throw ApiError.badRequest(`${field}: an image is still uploading, or its upload failed.`);
      }
      if (image.kind === 'invalid') {
        throw ApiError.badRequest(
          `${field}: the image "${image.src.slice(0, 100)}" is not from your library. Upload it first.`,
        );
      }
    }
  }

  private async assertInLibrary(user: CurrentUserData, ids: number[]): Promise<void> {
    const own = await this.assets.libraryIds(user.id, ids);
    const missing = ids.find((id) => !own.has(id));
    if (missing !== undefined) {
      throw ApiError.badRequest(`The image img:${encodeId(missing)} in the text is not in your library.`);
    }
  }
}
