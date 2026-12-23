import type { ValidationAcceptor, ValidationChecks } from 'langium';
import { AgentDbAstType, Agent, DataSource, Policy, Tool } from './generated/ast.js';
import type { AgentDbServices } from './agent-db-module.js';

/**
 * Register custom validation checks.
 */
export function registerValidationChecks(services: AgentDbServices) {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.AgentDbValidator;
    const checks: ValidationChecks<AgentDbAstType> = {
        Agent: [
            validator.checkAgentStartsWithCapital,
            validator.checkUniqueNames, // Validar nombres unicos
            validator.checkReadOnlyPolicy, // Validar operaciones de solo lectura
            validator.checkNoCredentials // Validar la no inclusion de credenciales delicados
        ],
        Tool: validator.checkOperationCompatibility, // Validar compatibilidad de la herramienta con la base de datos
        Policy: validator.checkPositiveMaximumResults, // Validar que "maximumResults" sea mayor que 0
        DataSource: validator.checkFlowInCatalog // Validar que los flujos existan en el catalogo
    };
    registry.register(checks, validator);
}

/**
 * Implementation of custom validations.
 */
export class AgentDbValidator {

    // Evitar que el nombre del agente empiece con una minuscula
    checkAgentStartsWithCapital(agent: Agent, accept: ValidationAcceptor): void {
        if (agent.name) {
            const firstChar = agent.name.substring(0, 1);
            if (firstChar.toUpperCase() !== firstChar) {
                accept(`warning`, `El nombre del agente debería empezar con una mayúscula.`, { node: agent, property: `name` });
            }
        }
    }

    // Evitar nombres duplicados en Tools y en DataSources
    checkUniqueNames(agent: Agent, accept: ValidationAcceptor): void {
        const toolNames = new Set<string>();
        for (const tool of agent.tools ?? []) {
            if (toolNames.has(tool.name)) {
                accept('error', `La herramienta '${tool.name}' esta duplicada en el agente '${agent.name}'.`, {
                    node: tool,
                    property: 'name'
                });
            } else {
                toolNames.add(tool.name);
            }
        }

        const dataSrcNames = new Set<string>();
        for (const dSrc of agent.dataSources ?? []) {
            if (dataSrcNames.has(dSrc.name)) {
                accept('error', `La fuente de datos '${dSrc.name}' esta duplicada en el agente '${agent.name}'.`, {
                    node: dSrc,
                    property: 'name'
                })
            } else {
                dataSrcNames.add(dSrc.name);
            }
        }
    }

    // Validar que no se puedan utilizar operaciones de escritura en herramientas de solo lectura
    checkReadOnlyPolicy(agent: Agent, accept: ValidationAcceptor): void {
        const isReadOnly = agent.policy?.rules?.includes(`readOnly`); // Al no tratarse de un bool se accede a la variable
        if(!isReadOnly) {
            return;
        }

        const writeOperations = [`insert`, `update`, `delete`, `create`];
        for (const tool of agent.tools ?? []) {
            if (tool.operation && writeOperations.includes(tool.operation.toLowerCase())) {
                accept('error', `La herramienta '${tool.name}' usa la operacion '${tool.operation}', pero el agente esta configurado como 'readOnly'.`, {
                    node: tool,
                    property: 'operation'
                });
            }
        }
    }

    // Validar que la herramienta sea compatible con la fuente de datos
    checkOperationCompatibility(tool: Tool, accept: ValidationAcceptor): void {
        const ds = tool.dataSource?.ref;
        if (!ds) {
            return;
        }

        if (tool.operation === `traverse` && ds.type === `mongodb`) {
            accept('error', `La operacion 'traverse' es propia de bases de datos de grafos (Neo4j) y no es compatible con '${ds.name}' (mongodb).`, {
                node: tool,
                property: 'operation'
            });
        }
    }

    // Validar que el limite: maximumResults debe ser positivo (>0)
    checkPositiveMaximumResults(policy: Policy, accept:ValidationAcceptor): void {
        const rules = policy.rules ?? [];
        for (let i = 0; i < rules.length; i++) {
            const rule = rules[i].trim();
            if (rule.startsWith('maximumResults')) {
                const match = rule.match(/maximumResults\s*(-?\d+)/);
                if (match) {
                    const limit = parseInt(match[1], 10);
                    if (limit <= 0) {
                        accept('error', `El limite 'maximumResults' debe ser un numero positivo mayor que 0 (actual: ${limit}).`, {
                            node: policy,
                            property: 'rules',
                            index: i
                        });
                    }
                }
            }
        }
    }

    // Validar que no se deben incluir credenciales en el modelo
    checkNoCredentials(agent: Agent, accept:ValidationAcceptor): void {
        const secretPattern = /(password|passwd|secret|api_?key|token|bearer|mongodb\+srv:\/\/|neo4j\+s\/\/)/i;
        if (agent.description && secretPattern.test(agent.description)) {
            accept('error', `Posible credencial detectada en la descripcion del agente. No incluyas informacion delicada en el DSL.`, {
                node: agent,
                property: 'description'
            });
        }

        for (const dSrc of agent.dataSources ?? []) {
            if (dSrc.flow && secretPattern.test(dSrc.flow)) {
                accept('error', `Posible credencial detectada en el flujo de '${dSrc.name}'. Usa solo el identficador del flujo.`, {
                    node: dSrc,
                    property: 'flow'
                });
            }
        }

        for (const tool of agent.tools ?? []) {
            if (tool.description && secretPattern.test(tool.description)) {
                accept('error', `Posible credencial detectada en la descripcion de la herramienta '${tool.name}'.`, {
                    node: tool,
                    property: 'description'
                });
            }
        }
    }

    // Validar que los flujos existan en el catalogo
    checkFlowInCatalog(dataSource: DataSource, accept:ValidationAcceptor):void {
        const validFlows = new Set([
            'fetch-agent-profiles',
            'analyze-utility-combos',
            'find-related-products',
            'search-products'
        ]);

        if (dataSource.flow && !validFlows.has(dataSource.flow)) {
             accept('error', `El flujo '${dataSource.flow}' no existe en el catálogo de flujos permitidos.`, {
                node: dataSource,
                property: 'flow'
            });
        }
    }
}
