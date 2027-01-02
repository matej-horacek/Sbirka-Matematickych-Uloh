import { Injectable, type PipeTransform } from '@nestjs/common';

@Injectable()
export class FileSizeValidationPipe implements PipeTransform {
  transform(value: { size: number }) {
    // "value" is an object containing the file's attributes and metadata
    // 5MiB
    const fileSize = 1.024 * 1000 *1000 * 8;
    return value.size < fileSize;
  }
}

