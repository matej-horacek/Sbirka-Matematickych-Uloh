import { encodeId } from '../../src/common/utils/ids.js';
import {
  imageIdsIn,
  imagesIn,
  removeImages,
  replaceImageIds,
  tidyText,
} from '../../src/modules/problems/domain/problem-text.js';

const a = `img:${encodeId(1)}`;
const b = `img:${encodeId(2)}`;

describe('problem text', () => {
  it('tidyText: \\n line endings, no control characters; tabs, emoji and math stay', () => {
    expect(tidyText('a\r\nb\rc\u0000\u0007\td \\(x^2\\) 👩‍🏫')).toBe('a\nb\nc\td \\(x^2\\) 👩‍🏫');
  });

  it('finds images however they are written', () => {
    const text = `![x|60%|center](${a})\n\n- ![y](${b} "title")\n\n![z][ref]\n\n[ref]: https://example.test/p.png`;
    expect(imagesIn(text)).toEqual([
      { kind: 'library', id: 1 },
      { kind: 'library', id: 2 },
      { kind: 'invalid', src: 'https://example.test/p.png' },
    ]);
    expect(imageIdsIn(`![x](${a}) ![x](${a})`, null, `![y](${b})`)).toEqual([1, 2]);
  });

  it('a link, code or plain text is not an image', () => {
    expect(imagesIn(`[x](https://example.test)\n\n\`![x](${a})\`\n\n${a}`)).toEqual([]);
  });

  it.each([
    ['img:temp_123', 'unfinished'],
    ['/api/v1/auth/logout', 'invalid'],
    ['data:image/png;base64,AAAA', 'invalid'],
    ['img:not-an-id', 'invalid'],
  ])('%s is %s', (src, kind) => {
    expect(imagesIn(`![x](${src})`)).toMatchObject([{ kind }]);
  });

  it('replaceImageIds changes all ids at once, so swapped ids do not mix', () => {
    const swapped = new Map([
      [1, 2],
      [2, 1],
    ]);
    expect(replaceImageIds(`![x|60%](${a}) ![y](${b})`, swapped)).toBe(`![x|60%](${b}) ![y](${a})`);
  });

  it('removeImages takes out only the images it is told to', () => {
    expect(removeImages(`A ![x](${a}) B ![y](${b})`, (id) => id === 2)).toBe(`A  B ![y](${b})`);
  });
});
