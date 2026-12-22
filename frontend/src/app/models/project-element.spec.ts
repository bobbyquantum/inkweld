import { type Element as ElementDto, ElementType } from '../../api-client';
import { mapDtoToProjectElement } from './project-element';

describe('project-element model', () => {
  describe('mapDtoToProjectElement', () => {
    it('should convert API Element DTO to ProjectElement', () => {
      const dto: ElementDto = {
        id: 'test-id',
        name: 'Test Element',
        type: ElementType.Folder,
        parentId: null,
        order: 0,
        level: 1,
        expandable: true,
        version: 1,
        metadata: { key: 'value' },
      };

      const result = mapDtoToProjectElement(dto);

      expect(result).toEqual({
        id: 'test-id',
        name: 'Test Element',
        type: ElementType.Folder,
        parentId: null,
        order: 0,
        level: 1,
        expandable: true,
        version: 1,
        metadata: { key: 'value' },
        expanded: false,
        visible: true,
      });
    });
  });
});
