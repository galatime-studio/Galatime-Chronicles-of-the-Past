import { useTranslation } from 'react-i18next';
import { SkillTreeMap } from '@/components/game/skills/SkillTreeMap';
import type { SkillTreeLayout } from '@/utils/skillTreeLayout';

/** Playground wrapper around the shared map: view-only, with the playground's zoom copy. */
export function TestSkillTreeMap({ layout }: { layout: SkillTreeLayout }) {
    const { t } = useTranslation('playground');

    return (
        <SkillTreeMap
            layout={layout}
            labels={{
                zoomIn: t('playground.elements.skillTree.zoomIn'),
                zoomOut: t('playground.elements.skillTree.zoomOut'),
                fitView: t('playground.elements.skillTree.fitView'),
            }}
        />
    );
}
