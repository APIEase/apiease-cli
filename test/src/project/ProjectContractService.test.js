import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const currentDirectoryPath = path.dirname(fileURLToPath(import.meta.url));
const projectDirectoryPath = path.resolve(currentDirectoryPath, '..', '..', '..');
const contractDirectoryPath = path.join(projectDirectoryPath, 'contracts', 'apex-projects', 'v1');
const projectContractServiceModuleUrl = pathToFileURL(
  path.join(projectDirectoryPath, 'src', 'project', 'ProjectContractService.js'),
).href;

describe('ProjectContractService', () => {
  describe('validateFixtureDocument', () => {
    it('should validate every named document in the vendored compatibility fixtures', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const fixtureDocuments = await readAnnotatedFixtureDocuments();

      // Act
      const validationResults = fixtureDocuments.map(({ schemaDefinition, document }) => (
        projectContractService.validateFixtureDocument(schemaDefinition, document)
      ));

      // Assert
      assert.equal(validationResults.every(validationResult => validationResult.ok), true);
    });

    it('should reject a fixture document with an unsupported named definition', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();

      // Act
      const validationResult = projectContractService.validateFixtureDocument(
        'unpublishedDefinition',
        {},
      );

      // Assert
      assert.deepEqual(validationResult, {
        ok: false,
        diagnostics: [{ code: 'CONTRACT_SCHEMA_DEFINITION_UNSUPPORTED' }],
      });
    });
  });

  describe('validateProjectApiRequest', () => {
    it('accepts status v3 and rejects retired delivery versions and fields', async () => {
      const {ProjectContractService} = await import(projectContractServiceModuleUrl);
      const service = new ProjectContractService();
      const request = {contractVersion: 1, designContextContractVersion: 3, projectId: 'project-1',
        resourcePaths: ['resources/requests/page.json']};
      assert.equal(service.validateProjectApiRequest('/api/v1/projects/design-context', request).ok, true);
      assert.equal(service.validateProjectApiRequest('/api/v1/projects/design-context', {...request, designContextContractVersion: 1}).ok, false);
      assert.equal(service.validateProjectApiRequest('/api/v1/projects/design-context', {...request, resourcePaths: ['../private']}).ok, false);
      assert.equal(service.validateProjectApiRequest('/api/v1/projects/design-context', {...request, knownModuleDigests: ['tampered']}).ok, false);
    });
    it('should validate design-context and mutation requests against endpoint definitions', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const requestsByEndpoint = await readProjectRequestsByEndpoint();

      // Act
      const validationResults = [...requestsByEndpoint].map(([endpoint, document]) => (
        projectContractService.validateProjectApiRequest(endpoint, document)
      ));

      // Assert
      assert.equal(validationResults.every(validationResult => validationResult.ok), true);
    });

    it('should reject unknown request fields without applying schema defaults or removing data', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const requestDocument = {
        contractVersion: 1,
        privateCredential: 'must-remain-unreported',
      };

      // Act
      const validationResult = projectContractService.validateProjectApiRequest(
        '/api/v1/projects/bootstrap',
        requestDocument,
      );

      // Assert
      assert.equal(validationResult.ok, false);
      assert.deepEqual(requestDocument, {
        contractVersion: 1,
        privateCredential: 'must-remain-unreported',
      });
      assert.equal(JSON.stringify(validationResult).includes('must-remain-unreported'), false);
      assert.equal('wakeProjection' in requestDocument, false);
    });
  });

  describe('validateProjectApiResponse', () => {
    it('should accept the resulting baseline returned in a committed apply receipt', async () => {
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const applyResponse = await readWorkflowResponse('apply');
      const planResponse = await readWorkflowResponse('plan');
      applyResponse.result.resultingBaseline = {
        ...planResponse.result.baseline,
        liveRevision: applyResponse.result.resultingLiveRevision,
      };

      const result = projectContractService.validateProjectApiResponse(
        '/api/v1/projects/apply', applyResponse,
      );

      assert.deepEqual(result, { ok: true });
    });

    it('should reject a committed apply receipt with an incomplete resulting baseline', async () => {
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const applyResponse = await readWorkflowResponse('apply');
      applyResponse.result.resultingBaseline = { liveRevision: 1 };

      const result = projectContractService.validateProjectApiResponse(
        '/api/v1/projects/apply', applyResponse,
      );

      assert.equal(result.ok, false);
    });

    for (const operationDefinition of ['createOperation', 'updateOperation']) {
      it(`should accept description comparisons in ${operationDefinition}`, async () => {
        const { ProjectContractService } = await import(projectContractServiceModuleUrl);
        const projectContractService = new ProjectContractService();
        const planResponse = await readWorkflowResponse('plan');
        const operation = planResponse.result.operations.find(candidate => (
          candidate.operation === (operationDefinition === 'createOperation' ? 'create-if-absent' : 'update')
        ));
        operation.descriptionChange = { before: null, after: 'Reads one product page.' };

        const result = projectContractService.validateProjectApiResponse(
          '/api/v1/projects/plan', planResponse,
        );

        assert.deepEqual(result, { ok: true });
      });

      for (const descriptionChange of [
        { before: null },
        { before: 42, after: 'Description' },
        { before: null, after: 'Description', extra: true },
      ]) {
        it(`should reject malformed description comparison ${JSON.stringify(descriptionChange)} in ${operationDefinition}`, async () => {
          const { ProjectContractService } = await import(projectContractServiceModuleUrl);
          const projectContractService = new ProjectContractService();
          const planResponse = await readWorkflowResponse('plan');
          const operation = planResponse.result.operations.find(candidate => (
            candidate.operation === (operationDefinition === 'createOperation' ? 'create-if-absent' : 'update')
          ));
          operation.descriptionChange = descriptionChange;

          const result = projectContractService.validateProjectApiResponse(
            '/api/v1/projects/plan', planResponse,
          );

          assert.equal(result.ok, false);
        });
      }
    }

    it('should accept the authoritative change-set contract version in bootstrap artifacts', async () => {
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const bootstrapFixture = await readJson('fixtures/bootstrap-synchronized.json');
      const bootstrapResponse = bootstrapFixture.fixtures[0].document;
      bootstrapResponse.result.changeSetContractVersion = 1;

      const validationResult = projectContractService.validateProjectApiResponse(
        '/api/v1/projects/bootstrap',
        bootstrapResponse,
      );

      assert.deepEqual(validationResult, { ok: true });
    });

    it('should reject an unsupported change-set contract version in bootstrap artifacts', async () => {
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const bootstrapFixture = await readJson('fixtures/bootstrap-synchronized.json');
      const bootstrapResponse = bootstrapFixture.fixtures[0].document;
      bootstrapResponse.result.changeSetContractVersion = 2;

      const validationResult = projectContractService.validateProjectApiResponse(
        '/api/v1/projects/bootstrap',
        bootstrapResponse,
      );

      assert.equal(validationResult.ok, false);
      assert.deepEqual(validationResult.diagnostics, [{
        code: 'CONTRACT_CONST',
        path: '/result/changeSetContractVersion',
      }]);
    });

    it('should accept a deferred proposal response from the apply endpoint', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const proposalFixture = await readJson('fixtures/project-proposal-workflow.json');
      const proposalResponse = proposalFixture.fixtures.find(
        fixture => fixture.name === 'proposal-accepted',
      ).document;

      // Act
      const result = projectContractService.validateProjectApiResponse(
        '/api/v1/projects/apply',
        proposalResponse,
      );

      // Assert
      assert.deepEqual(result, { ok: true });
    });

    it('should validate every Project API fixture response for its endpoint and outcome', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const fixtureResponses = await readProjectFixtureResponses();

      // Act
      const validationResults = fixtureResponses.map(({ endpoint, document }) => (
        projectContractService.validateProjectApiResponse(endpoint, document)
      ));

      // Assert
      assert.equal(validationResults.every(validationResult => validationResult.ok), true);
    });

    const postCommitFailure = { code: 'PROJECT_POST_COMMIT_EFFECT_FAILED', effectIndex: 0 };
    const applyReceiptCases = [
      ['an empty post-commit failure list', { postCommitFailures: [] }, true],
      ['a post-commit failure with its index', { postCommitFailures: [postCommitFailure] }, true],
      ['a non-array failure list', { postCommitFailures: null }, false],
      ['an unknown failure code', { postCommitFailures: [{ ...postCommitFailure, code: 'UNKNOWN' }] }, false],
      ['a missing effect index', { postCommitFailures: [{ code: postCommitFailure.code }] }, false],
      ['a negative effect index', { postCommitFailures: [{ ...postCommitFailure, effectIndex: -1 }] }, false],
      ['a fractional effect index', { postCommitFailures: [{ ...postCommitFailure, effectIndex: 0.5 }] }, false],
      ['an extra failure field', { postCommitFailures: [{ ...postCommitFailure, message: 'extra' }] }, false],
      ['an extra receipt field', { postCommitFailures: [], unknown: true }, false],
    ];
    for (const [label, receiptFields, valid] of applyReceiptCases) {
      it(`should ${valid ? 'accept' : 'reject'} ${label} in a committed receipt`, async () => {
        const { ProjectContractService } = await import(projectContractServiceModuleUrl);
        const response = await readWorkflowResponse('apply');
        Object.assign(response.result, receiptFields);

        const result = new ProjectContractService().validateProjectApiResponse('/api/v1/projects/apply', response);

        assert.equal(result.ok, valid);
      });
    }

    it('should reject a valid response envelope when its outcome belongs to another endpoint', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const validateResponse = await readWorkflowResponse('validate');

      // Act
      const validationResult = projectContractService.validateProjectApiResponse(
        '/api/v1/projects/plan',
        validateResponse,
      );

      // Assert
      assert.deepEqual(validationResult, {
        ok: false,
        diagnostics: [{ code: 'CONTRACT_OUTCOME_UNSUPPORTED' }],
      });
    });

    it('should reject a malformed error envelope whose outcome differs from its error code', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const failureFixture = await readFailureFixture('stale-baseline');
      failureFixture.document.error.code = 'PROJECT_IDEMPOTENCY_CONFLICT';

      // Act
      const validationResult = projectContractService.validateProjectApiResponse(
        failureFixture.endpoint,
        failureFixture.document,
      );

      // Assert
      assert.deepEqual(validationResult, {
        ok: false,
        diagnostics: [{ code: 'CONTRACT_ERROR_CODE_MISMATCH', path: '/error/code' }],
      });
    });
  });

  describe('validateCanonicalResourceChangeSet', () => {
    it('should accept optional descriptions for every resource family', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const changeSet = await readCanonicalResourceChangeSet();
      changeSet.creates = buildDescribedCreates();
      changeSet.updates = [];

      // Act
      const validationResult = projectContractService.validateCanonicalResourceChangeSet(changeSet);

      // Assert
      assert.deepEqual(validationResult, { ok: true });
    });

    it('should reject null descriptions for every resource family', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const changeSet = await readCanonicalResourceChangeSet();
      changeSet.creates = buildDescribedCreates().map(create => ({
        ...create,
        source: { ...create.source, description: null },
      }));
      changeSet.updates = [];

      // Act
      const validationResult = projectContractService.validateCanonicalResourceChangeSet(changeSet);

      // Assert
      assert.equal(validationResult.ok, false);
    });

    it('should accept explicit empty descriptions for every resource family', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const changeSet = await readCanonicalResourceChangeSet();
      changeSet.creates = buildDescribedCreates().map(create => ({
        ...create,
        source: { ...create.source, description: '' },
      }));
      changeSet.updates = [];

      // Act
      const validationResult = projectContractService.validateCanonicalResourceChangeSet(changeSet);

      // Assert
      assert.deepEqual(validationResult, { ok: true });
    });

    it('should validate the Canonical Resource Change Set from the authoritative fixture', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const changeSet = await readCanonicalResourceChangeSet();

      // Act
      const validationResult = projectContractService.validateCanonicalResourceChangeSet(changeSet);

      // Assert
      assert.deepEqual(validationResult, { ok: true });
    });

    it('should reject an unsupported change-set contract version', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const changeSet = await readCanonicalResourceChangeSet();
      changeSet.contractVersion = 2;

      // Act
      const validationResult = projectContractService.validateCanonicalResourceChangeSet(changeSet);

      // Assert
      assert.equal(validationResult.ok, false);
    });
  });

  describe('validateLocalState', () => {
    it('should validate local state from the synchronized bootstrap fixture', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const projectContractService = new ProjectContractService();
      const bootstrapFixture = await readBootstrapFixture('bootstrap-synchronized');
      const bootstrapResult = bootstrapFixture.document.result;
      const localState = {
        localStateVersion: bootstrapResult.localState.localStateVersion,
        projectIdentity: bootstrapResult.projectIdentity,
        baseline: bootstrapResult.localState.baseline,
        resources: bootstrapResult.bindings,
      };

      // Act
      const validationResult = projectContractService.validateLocalState(localState);

      // Assert
      assert.deepEqual(validationResult, { ok: true });
    });

    it('should return bounded secret-safe diagnostics for invalid local state', async () => {
      // Arrange
      const { MAXIMUM_CONTRACT_DIAGNOSTICS, ProjectContractService } = await import(
        projectContractServiceModuleUrl
      );
      const projectContractService = new ProjectContractService();
      const localState = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [
        `secret-${index}`,
        `protected-value-${index}`,
      ]));

      // Act
      const validationResult = projectContractService.validateLocalState(localState);

      // Assert
      assert.equal(validationResult.ok, false);
      assert.equal(validationResult.diagnostics.length <= MAXIMUM_CONTRACT_DIAGNOSTICS, true);
      assert.equal(JSON.stringify(validationResult).includes('protected-value-'), false);
      assert.equal(validationResult.diagnostics.every(diagnostic => (
        Object.keys(diagnostic).every(key => ['code', 'path'].includes(key))
      )), true);
    });
  });
});

function buildDescribedCreates() {
  const common = { contractVersion: 1, formatVersion: 1 };

  return [
    buildCreate('request', 'fetch-products', {
      ...common,
      name: 'Fetch products',
      description: 'Fetches products.',
      type: 'http',
      method: 'GET',
      address: 'https://example.invalid/products',
      parameters: [],
      triggers: [],
    }),
    buildCreate('widget', 'product-card', {
      ...common,
      name: 'Product card',
      description: 'Renders a product card.',
      liquid: '<p>Product</p>',
      javascript: '',
      externalJavascriptUrls: [],
      disableJavascript: true,
    }),
    buildCreate('variable', 'api-origin', {
      ...common,
      name: 'API origin',
      description: 'Selects the API origin.',
      sensitive: false,
      value: 'https://example.invalid',
    }),
    buildCreate('function', 'format-product', {
      ...common,
      name: 'Format product',
      description: 'Formats a product.',
      type: 'liquid',
      liquid: '{{ product.title }}',
      parameters: [],
    }),
  ];
}

function buildCreate(resourceType, handle, source) {
  return {
    resourceType,
    handle,
    source: { ...source, resourceType, handle },
  };
}

async function readJson(relativePath) {
  const fileContent = await fs.readFile(path.join(contractDirectoryPath, relativePath), 'utf8');

  return JSON.parse(fileContent);
}

async function readAnnotatedFixtureDocuments() {
  const fixtureFileNames = (await fs.readdir(path.join(contractDirectoryPath, 'fixtures')))
    .filter(fixtureFileName => fixtureFileName !== 'unified-project-contracts.json');
  const fixtureDocuments = await Promise.all(fixtureFileNames.map(async fixtureFileName => (
    collectAnnotatedDocuments(await readJson(path.join('fixtures', fixtureFileName)))
  )));

  return fixtureDocuments.flat();
}

function collectAnnotatedDocuments(value) {
  if (Array.isArray(value)) {
    return value.flatMap(collectAnnotatedDocuments);
  }

  if (!value || typeof value !== 'object') {
    return [];
  }

  const currentDocument = typeof value.schemaDefinition === 'string'
    && Object.hasOwn(value, 'document')
    ? [{ schemaDefinition: value.schemaDefinition, document: value.document }]
    : [];

  return currentDocument.concat(Object.values(value).flatMap(collectAnnotatedDocuments));
}

async function readProjectRequestsByEndpoint() {
  const workflowFixture = await readJson('fixtures/project-workflow-success.json');
  const bootstrapRequest = { contractVersion: 1 };
  const designContextRequest = {contractVersion: 1, designContextContractVersion: 3, projectId: 'project-1'};
  const requestsByEndpoint = new Map([
    ['/api/v1/projects/bootstrap', bootstrapRequest],
    ['/api/v1/projects/design-context', designContextRequest],
  ]);

  for (const pair of workflowFixture.pairs) {
    requestsByEndpoint.set(pair.endpoint, pair.request.document);
  }

  return requestsByEndpoint;
}

async function readProjectFixtureResponses() {
  const bootstrapFixture = await readJson('fixtures/bootstrap-synchronized.json');
  const workflowFixture = await readJson('fixtures/project-workflow-success.json');
  const failureFixture = await readJson('fixtures/project-failures.json');
  const bootstrapResponses = bootstrapFixture.fixtures.map(fixture => ({
    endpoint: '/api/v1/projects/bootstrap',
    document: fixture.document,
  }));
  const workflowResponses = workflowFixture.pairs.map(pair => ({
    endpoint: pair.endpoint,
    document: pair.response.document,
  }));
  const failureResponses = failureFixture.fixtures.map(fixture => ({
    endpoint: fixture.endpoint,
    document: fixture.document,
  }));

  return bootstrapResponses.concat(workflowResponses, failureResponses);
}

async function readWorkflowResponse(pairName) {
  const workflowFixture = await readJson('fixtures/project-workflow-success.json');

  return workflowFixture.pairs.find(pair => pair.name === pairName).response.document;
}

async function readFailureFixture(fixtureName) {
  const failureFixture = await readJson('fixtures/project-failures.json');

  return structuredClone(failureFixture.fixtures.find(fixture => fixture.name === fixtureName));
}

async function readWorkflowChangeSet() {
  const workflowFixture = await readJson('fixtures/project-workflow-success.json');

  return structuredClone(workflowFixture.pairs[0].request.document.changeSet);
}

async function readCanonicalResourceChangeSet() {
  const unifiedFixture = await readJson('fixtures/unified-project-contracts.json');
  const changeSetFixture = unifiedFixture.fixtures.find(
    fixture => fixture.schemaDefinition === 'canonicalResourceChangeSet',
  );

  return structuredClone(changeSetFixture.document);
}

async function readBootstrapFixture(fixtureName) {
  const bootstrapFixture = await readJson('fixtures/bootstrap-synchronized.json');

  return bootstrapFixture.fixtures.find(fixture => fixture.name === fixtureName);
}

describe('ProjectContractService function parameter descriptions', () => {
  describe('validateFixtureDocument', () => {
    const source = { contractVersion: 1, formatVersion: 1, resourceType: 'function',
      handle: 'legacy-function', name: 'Legacy function', description: 'Top-level purpose',
      type: 'liquid', liquid: '{{ input }}', parameters: [{ name: 'input', type: 'string' }] };
    it('should accept a server-exported function with an omitted optional parameter description', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      // Act and Assert
      assert.deepEqual(new ProjectContractService().validateFixtureDocument('canonicalFunctionSource', source), { ok: true });
      assert.equal(Object.hasOwn(source.parameters[0], 'description'), false);
    });
    it('should still reject a null parameter description', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const invalidSource = { ...source, parameters: [{ ...source.parameters[0], description: null }] };
      // Act and Assert
      assert.equal(new ProjectContractService().validateFixtureDocument('canonicalFunctionSource', invalidSource).ok, false);
    });
    it('should still require the function top-level description', async () => {
      // Arrange
      const { ProjectContractService } = await import(projectContractServiceModuleUrl);
      const { description, ...invalidSource } = source;
      // Act and Assert
      assert.equal(new ProjectContractService().validateFixtureDocument('canonicalFunctionSource', invalidSource).ok, false);
    });
  });
});
